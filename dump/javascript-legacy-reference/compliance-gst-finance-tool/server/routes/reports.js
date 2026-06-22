const express = require('express');
const router = express.Router();
const pool = require('../config/database');
const authMiddleware = require('../middleware/auth');
const { enforceClientAccess } = require('../middleware/clientAccess');
const { getComplianceSettings, normalizeComplianceSettings } = require('../utils/complianceSettings');
const {
  fetchPortalReturnStatusRowsViaPlaywright,
  buildGstPortalPlaywrightErrorMessage,
} = require('../utils/gstPortalPlaywright');

// Apply auth middleware to all routes
router.use(authMiddleware);
router.use(enforceClientAccess());

const COMPLIANCE_OVERRIDE_MODULES = new Set(['gstr1', 'gstr2b', 'gstr3b', 'ims', 'books']);
const APPROVAL_STATUSES = new Set(['PENDING', 'APPROVED', 'REJECTED']);
const FILING_RETURN_TYPES = new Set(['GSTR1', 'GSTR3B']);
const FILING_STATUS_VALUES = new Set(['FILED', 'NOT_FILED', 'PENDING', 'NIL_FILED', 'NOT_APPLICABLE']);
const PORTAL_MONTHS = {
  JANUARY: 1,
  FEBRUARY: 2,
  MARCH: 3,
  APRIL: 4,
  MAY: 5,
  JUNE: 6,
  JULY: 7,
  AUGUST: 8,
  SEPTEMBER: 9,
  OCTOBER: 10,
  NOVEMBER: 11,
  DECEMBER: 12,
};
const PORTAL_MAX_RETRY_ATTEMPTS = toPositiveInt(process.env.GST_PORTAL_PLAYWRIGHT_MAX_RETRIES) || 3;
const PORTAL_PLAYWRIGHT_TIMEOUT_MS = toPositiveInt(process.env.GST_PORTAL_PLAYWRIGHT_TIMEOUT_MS) || 60000;

function toPositiveInt(value) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function normalizeApprovalStatus(value, fallback = 'PENDING') {
  const normalized = String(value || '')
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_');
  return APPROVAL_STATUSES.has(normalized) ? normalized : fallback;
}

function normalizeModuleKey(value) {
  const normalized = String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (normalized === 'book' || normalized === 'books_sales' || normalized === 'books_purchases') return 'books';
  if (COMPLIANCE_OVERRIDE_MODULES.has(normalized)) return normalized;
  return null;
}

function normalizeOverrideStatus(value) {
  const text = String(value || '').trim();
  return text ? text.slice(0, 64) : null;
}

function normalizeReturnPeriodValue(value) {
  const text = String(value || '').trim();
  return /^\d{6}$/.test(text) ? text : null;
}

function normalizeFilingReturnType(value) {
  const normalized = String(value || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  if (FILING_RETURN_TYPES.has(normalized)) return normalized;
  if (normalized === 'GSTR1' || normalized === 'GSTR01' || normalized === '1') return 'GSTR1';
  if (normalized === 'GSTR3B' || normalized === 'GSTR03B' || normalized === '3B') return 'GSTR3B';
  return null;
}

function normalizeFilingStatus(value, fallback = 'NOT_FILED') {
  const normalized = String(value || '')
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_')
    .replace(/[^A-Z_]/g, '');

  if (!normalized) return fallback;
  if (FILING_STATUS_VALUES.has(normalized)) return normalized;
  if (['FILED', 'SUBMITTED', 'DONE', 'YES'].includes(normalized)) return 'FILED';
  if (['NIL', 'NILRETURN', 'NIL_FILED'].includes(normalized)) return 'NIL_FILED';
  if (['PENDING', 'IN_PROGRESS', 'DUE', 'OVERDUE'].includes(normalized)) return 'PENDING';
  if (['NOTFILED', 'NOT_FILED', 'NO'].includes(normalized)) return 'NOT_FILED';
  if (['NA', 'N_A', 'NOTAPPLICABLE', 'NOT_APPLICABLE'].includes(normalized)) return 'NOT_APPLICABLE';
  return fallback;
}

function filingStatusIndicatesFiled(status) {
  const normalized = normalizeFilingStatus(status, 'NOT_FILED');
  return normalized === 'FILED' || normalized === 'NIL_FILED';
}

function filingStatusToComplianceStatus(status) {
  const normalized = normalizeFilingStatus(status, 'NOT_FILED');
  if (normalized === 'FILED' || normalized === 'NIL_FILED') return 'Filed';
  if (normalized === 'NOT_APPLICABLE') return 'Not Available';
  return 'Pending';
}

function normalizeFilingSource(value, fallback = 'MANUAL') {
  const normalized = String(value || '')
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_')
    .replace(/[^A-Z0-9_]/g, '');
  if (!normalized) return fallback;
  return normalized.slice(0, 32);
}

function parseIsoDateValue(value) {
  if (value === null || value === undefined) return null;
  const raw = String(value).trim();
  if (!raw) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return null;
  const year = parsed.getUTCFullYear();
  const month = String(parsed.getUTCMonth() + 1).padStart(2, '0');
  const day = String(parsed.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function normalizeArn(value) {
  const text = String(value || '').trim();
  if (!text || text.toUpperCase() === 'NA' || text === '-') return null;
  return text.slice(0, 64);
}

function parsePortalDateValue(value) {
  if (value === null || value === undefined) return null;
  const raw = String(value).trim();
  if (!raw) return null;

  const ddmmyyyy = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (ddmmyyyy) {
    const day = Number(ddmmyyyy[1]);
    const month = Number(ddmmyyyy[2]);
    const year = Number(ddmmyyyy[3]);
    if (
      Number.isInteger(day) &&
      Number.isInteger(month) &&
      Number.isInteger(year) &&
      day >= 1 &&
      day <= 31 &&
      month >= 1 &&
      month <= 12
    ) {
      return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  return parseIsoDateValue(raw);
}

function parsePortalFyStartYear(financialYear, fallback = null) {
  const fromDate = String(financialYear?.year_start || '').slice(0, 4);
  if (/^\d{4}$/.test(fromDate)) return Number(fromDate);

  const fromName = String(financialYear?.name || '').match(/(\d{4})/);
  if (fromName) return Number(fromName[1]);

  return fallback;
}

function normalizePortalMonth(value) {
  const text = String(value || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z]/g, '');
  if (!text) return null;
  if (text in PORTAL_MONTHS) return PORTAL_MONTHS[text];
  const token = Object.keys(PORTAL_MONTHS).find((monthName) => monthName.startsWith(text));
  return token ? PORTAL_MONTHS[token] : null;
}

function resolvePortalReturnPeriod(row, fyStartYear) {
  const direct = normalizeReturnPeriodValue(
    row?.ret_prd || row?.return_period || row?.returnPeriod || row?.tax_period || row?.period || row?.fp
  );
  if (direct) return direct;

  const month = normalizePortalMonth(row?.taxp || row?.tax_period_label || row?.month || row?.period_label);
  if (!month || !fyStartYear) return null;
  const year = month >= 4 ? fyStartYear : fyStartYear + 1;
  return `${String(month).padStart(2, '0')}${year}`;
}

function extractPortalFilingEntries(rows, fyStartYear, validPeriodsSet) {
  const entries = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const returnType = normalizeFilingReturnType(row.rtntype || row.return_type || row.returnType);
    if (!returnType) continue;
    if (!['GSTR1', 'GSTR3B'].includes(returnType)) continue;

    const returnPeriod = resolvePortalReturnPeriod(row, fyStartYear);
    if (!returnPeriod || !validPeriodsSet.has(returnPeriod)) continue;

    const filingStatus = normalizeFilingStatus(row.status || row.filing_status || row.filingStatus, 'NOT_FILED');
    const filedDate = filingStatusIndicatesFiled(filingStatus)
      ? parsePortalDateValue(row.dof || row.filedDate || row.filing_date || row.filingDate || null)
      : null;
    const arn = filingStatusIndicatesFiled(filingStatus) ? normalizeArn(row.arn || row.reference_no || row.referenceNo) : null;

    entries.push({
      returnPeriod,
      returnType,
      filingStatus,
      filedDate,
      arn,
      source: 'GST_PORTAL',
      rawData: row,
    });
  }
  return entries;
}

function buildPortalFetchFailureMessage(error) {
  return buildGstPortalPlaywrightErrorMessage(error, {
    maxAttempts: PORTAL_MAX_RETRY_ATTEMPTS,
  });
}

function buildFilteredMonths(financialYear, { returnPeriod, start_date, end_date }) {
  const months = generateMonths(financialYear.year_start, financialYear.year_end);
  let filteredMonths = months;

  if (returnPeriod) {
    filteredMonths = filteredMonths.filter((month) => month.period === returnPeriod);
  }

  if (start_date) {
    const startBoundary = new Date(start_date);
    if (!Number.isNaN(startBoundary.getTime())) {
      filteredMonths = filteredMonths.filter((month) => {
        const monthDate = new Date(month.year, month.month - 1, 1);
        return monthDate >= startBoundary;
      });
    }
  }

  if (end_date) {
    const endBoundary = new Date(end_date);
    if (!Number.isNaN(endBoundary.getTime())) {
      filteredMonths = filteredMonths.filter((month) => {
        const monthDate = new Date(month.year, month.month - 1, 1);
        return monthDate <= endBoundary;
      });
    }
  }

  return filteredMonths;
}

function returnPeriodToMonthDate(returnPeriod) {
  const normalized = normalizeReturnPeriodValue(returnPeriod);
  if (!normalized) return null;
  const month = Number(normalized.slice(0, 2));
  const year = Number(normalized.slice(2));
  if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year)) return null;
  return `${year}-${String(month).padStart(2, '0')}-01`;
}

async function findClientFinancialYearByDate(db, clientId, dateValue) {
  const normalizedDate = parseIsoDateValue(dateValue);
  if (!normalizedDate) return null;
  const result = await db.query(
    `SELECT id, client_id, year_start, year_end, name, is_active
     FROM financial_years
     WHERE client_id = $1
       AND $2::date BETWEEN year_start::date AND year_end::date
     ORDER BY is_active DESC, year_start DESC, id DESC
     LIMIT 1`,
    [clientId, normalizedDate]
  );
  return result.rows[0] || null;
}

async function findClientFinancialYearByRange(db, clientId, yearStart, yearEnd) {
  if (!yearStart || !yearEnd) return null;
  const result = await db.query(
    `SELECT id, client_id, year_start, year_end, name, is_active
     FROM financial_years
     WHERE client_id = $1
       AND year_start::date = $2::date
       AND year_end::date = $3::date
     LIMIT 1`,
    [clientId, yearStart, yearEnd]
  );
  return result.rows[0] || null;
}

async function findActiveClientFinancialYear(db, clientId) {
  const result = await db.query(
    `SELECT id, client_id, year_start, year_end, name, is_active
     FROM financial_years
     WHERE client_id = $1
     ORDER BY is_active DESC, year_start DESC, id DESC
     LIMIT 1`,
    [clientId]
  );
  return result.rows[0] || null;
}

async function resolveFinancialYearForClient(db, clientId, requestedFinancialYearId, filters = {}) {
  const directResult = await db.query(
    `SELECT id, client_id, year_start, year_end, name, is_active
     FROM financial_years
     WHERE id = $1 AND client_id = $2
     LIMIT 1`,
    [requestedFinancialYearId, clientId]
  );
  if (directResult.rows[0]) {
    return { financialYear: directResult.rows[0], requestedFinancialYearId, wasRemapped: false, reason: 'direct' };
  }

  const filterDate =
    returnPeriodToMonthDate(filters.returnPeriod) ||
    parseIsoDateValue(filters.start_date) ||
    parseIsoDateValue(filters.end_date);
  const byFilterDate = await findClientFinancialYearByDate(db, clientId, filterDate);
  if (byFilterDate) {
    return { financialYear: byFilterDate, requestedFinancialYearId, wasRemapped: true, reason: 'filter_date' };
  }

  const requestedResult = await db.query(
    `SELECT id, client_id, year_start, year_end, name, is_active
     FROM financial_years
     WHERE id = $1
     LIMIT 1`,
    [requestedFinancialYearId]
  );
  const requestedYear = requestedResult.rows[0] || null;
  if (requestedYear) {
    const byRange = await findClientFinancialYearByRange(
      db,
      clientId,
      requestedYear.year_start,
      requestedYear.year_end
    );
    if (byRange) {
      return { financialYear: byRange, requestedFinancialYearId, wasRemapped: true, reason: 'matching_year_range' };
    }
  }

  const activeYear = await findActiveClientFinancialYear(db, clientId);
  if (activeYear) {
    return { financialYear: activeYear, requestedFinancialYearId, wasRemapped: true, reason: 'client_active_fallback' };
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
    console.error('GST activity log error:', error);
  }
}

async function upsertFilingSummaryEntries(db, clientId, financialYearId, actorId, entries) {
  let upserted = 0;
  for (const entry of entries) {
    const result = await db.query(
      `INSERT INTO gst_filing_summary (
         client_id,
         financial_year_id,
         return_period,
         return_type,
         filing_status,
         filed_date,
         due_date,
         arn,
         source,
         raw_data,
         synced_at,
         created_by,
         updated_at
       )
       VALUES ($1, $2, $3, $4, $5, $6::date, $7::date, $8, $9, $10::jsonb, CURRENT_TIMESTAMP, $11, CURRENT_TIMESTAMP)
       ON CONFLICT (client_id, financial_year_id, return_period, return_type)
       DO UPDATE SET
         filing_status = EXCLUDED.filing_status,
         filed_date = EXCLUDED.filed_date,
         due_date = EXCLUDED.due_date,
         arn = EXCLUDED.arn,
         source = EXCLUDED.source,
         raw_data = EXCLUDED.raw_data,
         synced_at = CURRENT_TIMESTAMP,
         created_by = EXCLUDED.created_by,
         updated_at = CURRENT_TIMESTAMP`,
      [
        clientId,
        financialYearId,
        entry.returnPeriod,
        entry.returnType,
        entry.filingStatus,
        entry.filedDate,
        entry.dueDate,
        entry.arn,
        entry.source,
        entry.rawData ? JSON.stringify(entry.rawData) : null,
        actorId,
      ]
    );
    upserted += result.rowCount || 0;
  }
  return upserted;
}

// Get Reconciliation Summary Report (OPTIMIZED - batch queries)
router.get('/reconciliation-summary/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId, start_date, end_date } = req.query;

    if (!financialYearId) {
      return res.status(400).json({ message: 'Financial year is required' });
    }

    // Get all return periods for this financial year
    const params = [clientId, financialYearId];
    let rangeFilter = '';
    if (start_date) {
      params.push(start_date);
      rangeFilter += ` AND to_date(return_period, 'MMYYYY') >= $${params.length}::date`;
    }
    if (end_date) {
      params.push(end_date);
      rangeFilter += ` AND to_date(return_period, 'MMYYYY') <= $${params.length}::date`;
    }

    // Run all aggregated queries in parallel instead of N+1 loop
    const [periodsResult, gstr1Agg, booksSalesAgg, gstr2bAgg, booksPurchasesAgg, gstr3bData] = await Promise.all([
      // Get distinct return periods
      pool.query(
        `SELECT DISTINCT return_period FROM (
          SELECT return_period FROM gstr1_data 
          WHERE client_id = $1 AND financial_year_id = $2${rangeFilter}
          UNION
          SELECT return_period FROM gstr2b_data 
          WHERE client_id = $1 AND financial_year_id = $2${rangeFilter}
        ) p
        ORDER BY return_period`,
        params
      ),
      // GSTR-1 summary by return_period
      pool.query(
        `SELECT return_period, COUNT(*) as count, COALESCE(SUM(taxable_value), 0) as total
         FROM gstr1_data WHERE client_id = $1 AND financial_year_id = $2
         GROUP BY return_period`,
        [clientId, financialYearId]
      ),
      // Books Sales summary by return_period
      pool.query(
        `SELECT return_period, COUNT(*) as count, COALESCE(SUM(taxable_value), 0) as total
         FROM books_sales WHERE client_id = $1 AND financial_year_id = $2
         GROUP BY return_period`,
        [clientId, financialYearId]
      ),
      // GSTR-2B summary by return_period
      pool.query(
        `SELECT return_period, COUNT(*) as count, COALESCE(SUM(taxable_value), 0) as total,
                COALESCE(SUM(CASE WHEN itc_availability IN ('Y', 'Yes', 'Available') THEN igst + cgst + sgst ELSE 0 END), 0) as itc_available
         FROM gstr2b_data WHERE client_id = $1 AND financial_year_id = $2
         GROUP BY return_period`,
        [clientId, financialYearId]
      ),
      // Books Purchases summary by return_period
      pool.query(
        `SELECT return_period, COUNT(*) as count, COALESCE(SUM(taxable_value), 0) as total,
                COALESCE(SUM(CASE WHEN itc_eligible = true THEN igst + cgst + sgst ELSE 0 END), 0) as itc_claimed
         FROM books_purchases WHERE client_id = $1 AND financial_year_id = $2
         GROUP BY return_period`,
        [clientId, financialYearId]
      ),
      // GSTR-3B data (all rows)
      pool.query(
        `SELECT * FROM gstr3b_data WHERE client_id = $1 AND financial_year_id = $2`,
        [clientId, financialYearId]
      ),
    ]);

    // Index results by return_period for O(1) lookup
    const gstr1Map = new Map(gstr1Agg.rows.map(r => [r.return_period, r]));
    const booksSalesMap = new Map(booksSalesAgg.rows.map(r => [r.return_period, r]));
    const gstr2bMap = new Map(gstr2bAgg.rows.map(r => [r.return_period, r]));
    const booksPurchasesMap = new Map(booksPurchasesAgg.rows.map(r => [r.return_period, r]));
    const gstr3bMap = new Map(gstr3bData.rows.map(r => [r.return_period, r]));

    const summaryByPeriod = [];

    for (const period of periodsResult.rows) {
      const returnPeriod = period.return_period;
      
      const gstr1 = gstr1Map.get(returnPeriod);
      const booksSales = booksSalesMap.get(returnPeriod);
      const gstr2b = gstr2bMap.get(returnPeriod);
      const booksPurchases = booksPurchasesMap.get(returnPeriod);
      const gstr3b = gstr3bMap.get(returnPeriod);

      summaryByPeriod.push({
        returnPeriod,
        sales: {
          gstr1Count: parseInt(gstr1?.count || 0),
          gstr1Total: parseFloat(gstr1?.total || 0),
          booksCount: parseInt(booksSales?.count || 0),
          booksTotal: parseFloat(booksSales?.total || 0),
          difference: parseFloat(gstr1?.total || 0) - parseFloat(booksSales?.total || 0),
        },
        purchases: {
          gstr2bCount: parseInt(gstr2b?.count || 0),
          gstr2bTotal: parseFloat(gstr2b?.total || 0),
          itcAvailable: parseFloat(gstr2b?.itc_available || 0),
          booksCount: parseInt(booksPurchases?.count || 0),
          booksTotal: parseFloat(booksPurchases?.total || 0),
          itcClaimed: parseFloat(booksPurchases?.itc_claimed || 0),
        },
        gstr3b: gstr3b || null,
      });
    }

    // Calculate totals
    const totals = summaryByPeriod.reduce((acc, period) => ({
      gstr1Total: acc.gstr1Total + period.sales.gstr1Total,
      booksTotal: acc.booksTotal + period.sales.booksTotal,
      gstr2bTotal: acc.gstr2bTotal + period.purchases.gstr2bTotal,
      purchasesTotal: acc.purchasesTotal + period.purchases.booksTotal,
      itcAvailable: acc.itcAvailable + period.purchases.itcAvailable,
      itcClaimed: acc.itcClaimed + period.purchases.itcClaimed,
    }), {
      gstr1Total: 0, booksTotal: 0, gstr2bTotal: 0, purchasesTotal: 0, itcAvailable: 0, itcClaimed: 0
    });

    res.json({
      data: {
        periods: summaryByPeriod,
        totals,
      }
    });
  } catch (error) {
    console.error('Reconciliation summary error:', error);
    res.status(500).json({ message: 'Failed to generate reconciliation summary' });
  }
});

// Get Matched Transactions Report
router.get('/matched/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId, returnPeriod, type, start_date, end_date } = req.query;

    if (!financialYearId) {
      return res.status(400).json({ message: 'Financial year is required' });
    }

    let matchedData = [];

    if (type === 'sales' || !type) {
      // Get matched sales
      let salesQuery = `
        SELECT g.invoice_number, g.invoice_date, g.receiver_gstin, g.taxable_value,
               g.igst, g.cgst, g.sgst, g.return_period, 'sales' as type
        FROM gstr1_data g
        INNER JOIN books_sales b ON 
          UPPER(REGEXP_REPLACE(g.invoice_number, '[^A-Z0-9]', '', 'gi')) = 
          UPPER(REGEXP_REPLACE(b.invoice_number, '[^A-Z0-9]', '', 'gi'))
          AND ABS(g.taxable_value - b.taxable_value) <= 1
        WHERE g.client_id = $1 AND g.financial_year_id = $2
      `;
      const params = [clientId, financialYearId];
      
      if (returnPeriod) {
        salesQuery += ` AND g.return_period = $3`;
        params.push(returnPeriod);
      }

      if (start_date) {
        params.push(start_date);
        salesQuery += ` AND to_date(g.return_period, 'MMYYYY') >= $${params.length}::date`;
      }

      if (end_date) {
        params.push(end_date);
        salesQuery += ` AND to_date(g.return_period, 'MMYYYY') <= $${params.length}::date`;
      }

      const salesResult = await pool.query(salesQuery, params);
      matchedData = [...matchedData, ...salesResult.rows];
    }

    if (type === 'purchases' || !type) {
      // Get matched purchases
      let purchasesQuery = `
        SELECT g.supplier_gstin, g.invoice_number, g.invoice_date, g.taxable_value,
               g.igst, g.cgst, g.sgst, g.itc_availability, g.return_period, 'purchases' as type
        FROM gstr2b_data g
        INNER JOIN books_purchases b ON 
          UPPER(REPLACE(g.supplier_gstin, ' ', '')) = UPPER(REPLACE(b.supplier_gstin, ' ', ''))
          AND UPPER(REGEXP_REPLACE(g.invoice_number, '[^A-Z0-9]', '', 'gi')) = 
              UPPER(REGEXP_REPLACE(b.invoice_number, '[^A-Z0-9]', '', 'gi'))
          AND ABS(g.taxable_value - b.taxable_value) <= 1
        WHERE g.client_id = $1 AND g.financial_year_id = $2
      `;
      const params = [clientId, financialYearId];
      
      if (returnPeriod) {
        purchasesQuery += ` AND g.return_period = $3`;
        params.push(returnPeriod);
      }

      if (start_date) {
        params.push(start_date);
        purchasesQuery += ` AND to_date(g.return_period, 'MMYYYY') >= $${params.length}::date`;
      }

      if (end_date) {
        params.push(end_date);
        purchasesQuery += ` AND to_date(g.return_period, 'MMYYYY') <= $${params.length}::date`;
      }

      const purchasesResult = await pool.query(purchasesQuery, params);
      matchedData = [...matchedData, ...purchasesResult.rows];
    }

    res.json({
      data: matchedData,
      count: matchedData.length,
    });
  } catch (error) {
    console.error('Matched report error:', error);
    res.status(500).json({ message: 'Failed to generate matched report' });
  }
});

// Get Mismatched Transactions Report
router.get('/mismatched/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId, returnPeriod, type, start_date, end_date } = req.query;

    if (!financialYearId) {
      return res.status(400).json({ message: 'Financial year is required' });
    }

    let mismatchedData = [];

    if (type === 'sales' || !type) {
      // Get mismatched sales (matched by invoice but different values)
      let salesQuery = `
        SELECT g.invoice_number, g.invoice_date, g.receiver_gstin, 
               g.taxable_value as gstr1_taxable, b.taxable_value as books_taxable,
               g.igst as gstr1_igst, b.igst as books_igst,
               g.cgst as gstr1_cgst, b.cgst as books_cgst,
               g.sgst as gstr1_sgst, b.sgst as books_sgst,
               g.return_period, 'sales' as type
        FROM gstr1_data g
        INNER JOIN books_sales b ON 
          UPPER(REGEXP_REPLACE(g.invoice_number, '[^A-Z0-9]', '', 'gi')) = 
          UPPER(REGEXP_REPLACE(b.invoice_number, '[^A-Z0-9]', '', 'gi'))
        WHERE g.client_id = $1 AND g.financial_year_id = $2
          AND (ABS(g.taxable_value - b.taxable_value) > 1
               OR ABS(g.igst - b.igst) > 1
               OR ABS(g.cgst - b.cgst) > 1
               OR ABS(g.sgst - b.sgst) > 1)
      `;
      const params = [clientId, financialYearId];
      
      if (returnPeriod) {
        salesQuery += ` AND g.return_period = $3`;
        params.push(returnPeriod);
      }

      if (start_date) {
        params.push(start_date);
        salesQuery += ` AND to_date(g.return_period, 'MMYYYY') >= $${params.length}::date`;
      }

      if (end_date) {
        params.push(end_date);
        salesQuery += ` AND to_date(g.return_period, 'MMYYYY') <= $${params.length}::date`;
      }

      const salesResult = await pool.query(salesQuery, params);
      mismatchedData = [...mismatchedData, ...salesResult.rows];
    }

    if (type === 'purchases' || !type) {
      // Get mismatched purchases
      let purchasesQuery = `
        SELECT g.supplier_gstin, g.invoice_number, g.invoice_date,
               g.taxable_value as gstr2b_taxable, b.taxable_value as books_taxable,
               g.igst as gstr2b_igst, b.igst as books_igst,
               g.cgst as gstr2b_cgst, b.cgst as books_cgst,
               g.sgst as gstr2b_sgst, b.sgst as books_sgst,
               g.itc_availability, b.itc_eligible,
               g.return_period, 'purchases' as type
        FROM gstr2b_data g
        INNER JOIN books_purchases b ON 
          UPPER(REPLACE(g.supplier_gstin, ' ', '')) = UPPER(REPLACE(b.supplier_gstin, ' ', ''))
          AND UPPER(REGEXP_REPLACE(g.invoice_number, '[^A-Z0-9]', '', 'gi')) = 
              UPPER(REGEXP_REPLACE(b.invoice_number, '[^A-Z0-9]', '', 'gi'))
        WHERE g.client_id = $1 AND g.financial_year_id = $2
          AND (ABS(g.taxable_value - b.taxable_value) > 1
               OR ABS(g.igst - b.igst) > 1
               OR ABS(g.cgst - b.cgst) > 1
               OR ABS(g.sgst - b.sgst) > 1)
      `;
      const params = [clientId, financialYearId];
      
      if (returnPeriod) {
        purchasesQuery += ` AND g.return_period = $3`;
        params.push(returnPeriod);
      }

      if (start_date) {
        params.push(start_date);
        purchasesQuery += ` AND to_date(g.return_period, 'MMYYYY') >= $${params.length}::date`;
      }

      if (end_date) {
        params.push(end_date);
        purchasesQuery += ` AND to_date(g.return_period, 'MMYYYY') <= $${params.length}::date`;
      }

      const purchasesResult = await pool.query(purchasesQuery, params);
      mismatchedData = [...mismatchedData, ...purchasesResult.rows];
    }

    res.json({
      data: mismatchedData,
      count: mismatchedData.length,
    });
  } catch (error) {
    console.error('Mismatched report error:', error);
    res.status(500).json({ message: 'Failed to generate mismatched report' });
  }
});

// Get Missing Transactions Report
router.get('/missing/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId, returnPeriod, type, source, start_date, end_date } = req.query;

    if (!financialYearId) {
      return res.status(400).json({ message: 'Financial year is required' });
    }

    let missingData = [];

    if (type === 'sales' || !type) {
      if (source === 'gstr1' || !source) {
        // Missing in GSTR-1 (present in Books but not in GSTR-1)
        let missingInGstr1Query = `
          SELECT b.invoice_number, COALESCE(b.book_date, b.invoice_date) as invoice_date, b.customer_gstin, b.customer_name,
                 b.taxable_value, b.igst, b.cgst, b.sgst, b.return_period,
                 'sales' as type, 'missing_in_gstr1' as issue
          FROM books_sales b
          WHERE b.client_id = $1 AND b.financial_year_id = $2
            AND NOT EXISTS (
              SELECT 1 FROM gstr1_data g 
              WHERE g.client_id = b.client_id 
                AND g.financial_year_id = b.financial_year_id
                AND UPPER(REGEXP_REPLACE(g.invoice_number, '[^A-Z0-9]', '', 'gi')) = 
                    UPPER(REGEXP_REPLACE(b.invoice_number, '[^A-Z0-9]', '', 'gi'))
            )
        `;
        const params = [clientId, financialYearId];
        if (returnPeriod) {
          params.push(returnPeriod);
          missingInGstr1Query += ` AND b.return_period = $${params.length}`;
        }
        if (start_date) {
          params.push(start_date);
          missingInGstr1Query += ` AND to_date(b.return_period, 'MMYYYY') >= $${params.length}::date`;
        }
        if (end_date) {
          params.push(end_date);
          missingInGstr1Query += ` AND to_date(b.return_period, 'MMYYYY') <= $${params.length}::date`;
        }
        const result = await pool.query(missingInGstr1Query, params);
        missingData = [...missingData, ...result.rows];
      }

      if (source === 'books' || !source) {
        // Missing in Books (present in GSTR-1 but not in Books)
        let missingInBooksQuery = `
          SELECT g.invoice_number, g.invoice_date, g.receiver_gstin,
                 g.taxable_value, g.igst, g.cgst, g.sgst, g.return_period, g.invoice_type,
                 'sales' as type, 'missing_in_books' as issue
          FROM gstr1_data g
          WHERE g.client_id = $1 AND g.financial_year_id = $2
            AND NOT EXISTS (
              SELECT 1 FROM books_sales b 
              WHERE b.client_id = g.client_id 
                AND b.financial_year_id = g.financial_year_id
                AND UPPER(REGEXP_REPLACE(b.invoice_number, '[^A-Z0-9]', '', 'gi')) = 
                    UPPER(REGEXP_REPLACE(g.invoice_number, '[^A-Z0-9]', '', 'gi'))
            )
        `;
        const params = [clientId, financialYearId];
        if (returnPeriod) {
          params.push(returnPeriod);
          missingInBooksQuery += ` AND g.return_period = $${params.length}`;
        }
        if (start_date) {
          params.push(start_date);
          missingInBooksQuery += ` AND to_date(g.return_period, 'MMYYYY') >= $${params.length}::date`;
        }
        if (end_date) {
          params.push(end_date);
          missingInBooksQuery += ` AND to_date(g.return_period, 'MMYYYY') <= $${params.length}::date`;
        }
        const result = await pool.query(missingInBooksQuery, params);
        missingData = [...missingData, ...result.rows];
      }
    }

    if (type === 'purchases' || !type) {
      if (source === 'gstr2b' || !source) {
        // Missing in GSTR-2B (present in Books but not in 2B)
        let missingIn2bQuery = `
          SELECT b.invoice_number, COALESCE(b.book_voucher_date, b.invoice_date) as invoice_date, b.supplier_gstin, b.supplier_name,
                 b.taxable_value, b.igst, b.cgst, b.sgst, b.itc_eligible, b.return_period,
                 'purchases' as type, 'missing_in_gstr2b' as issue
          FROM books_purchases b
          WHERE b.client_id = $1 AND b.financial_year_id = $2
            AND NOT EXISTS (
              SELECT 1 FROM gstr2b_data g 
              WHERE g.client_id = b.client_id 
                AND g.financial_year_id = b.financial_year_id
                AND UPPER(REPLACE(g.supplier_gstin, ' ', '')) = UPPER(REPLACE(b.supplier_gstin, ' ', ''))
                AND UPPER(REGEXP_REPLACE(g.invoice_number, '[^A-Z0-9]', '', 'gi')) = 
                    UPPER(REGEXP_REPLACE(b.invoice_number, '[^A-Z0-9]', '', 'gi'))
            )
        `;
        const params = [clientId, financialYearId];
        if (returnPeriod) {
          params.push(returnPeriod);
          missingIn2bQuery += ` AND b.return_period = $${params.length}`;
        }
        if (start_date) {
          params.push(start_date);
          missingIn2bQuery += ` AND to_date(b.return_period, 'MMYYYY') >= $${params.length}::date`;
        }
        if (end_date) {
          params.push(end_date);
          missingIn2bQuery += ` AND to_date(b.return_period, 'MMYYYY') <= $${params.length}::date`;
        }
        const result = await pool.query(missingIn2bQuery, params);
        missingData = [...missingData, ...result.rows];
      }

      if (source === 'books' || !source) {
        // Missing in Books (present in 2B but not in Books)
        let missingInBooksQuery = `
          SELECT g.invoice_number, g.invoice_date, g.supplier_gstin,
                 g.taxable_value, g.igst, g.cgst, g.sgst, g.itc_availability, g.return_period,
                 'purchases' as type, 'missing_in_books' as issue
          FROM gstr2b_data g
          WHERE g.client_id = $1 AND g.financial_year_id = $2
            AND NOT EXISTS (
              SELECT 1 FROM books_purchases b 
              WHERE b.client_id = g.client_id 
                AND b.financial_year_id = g.financial_year_id
                AND UPPER(REPLACE(b.supplier_gstin, ' ', '')) = UPPER(REPLACE(g.supplier_gstin, ' ', ''))
                AND UPPER(REGEXP_REPLACE(b.invoice_number, '[^A-Z0-9]', '', 'gi')) = 
                    UPPER(REGEXP_REPLACE(g.invoice_number, '[^A-Z0-9]', '', 'gi'))
            )
        `;
        const params = [clientId, financialYearId];
        if (returnPeriod) {
          params.push(returnPeriod);
          missingInBooksQuery += ` AND g.return_period = $${params.length}`;
        }
        if (start_date) {
          params.push(start_date);
          missingInBooksQuery += ` AND to_date(g.return_period, 'MMYYYY') >= $${params.length}::date`;
        }
        if (end_date) {
          params.push(end_date);
          missingInBooksQuery += ` AND to_date(g.return_period, 'MMYYYY') <= $${params.length}::date`;
        }
        const result = await pool.query(missingInBooksQuery, params);
        missingData = [...missingData, ...result.rows];
      }
    }

    res.json({
      data: missingData,
      count: missingData.length,
    });
  } catch (error) {
    console.error('Missing report error:', error);
    res.status(500).json({ message: 'Failed to generate missing report' });
  }
});

// Get Compliance Status Report (OPTIMIZED - single batch query instead of N+1)
router.get('/compliance/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId, returnPeriod, start_date, end_date } = req.query;

    if (!financialYearId) {
      return res.status(400).json({ message: 'Financial year is required' });
    }

    // Get financial year details
    const fyResult = await pool.query(
      `SELECT * FROM financial_years WHERE id = $1`,
      [financialYearId]
    );

    if (fyResult.rows.length === 0) {
      return res.status(404).json({ message: 'Financial year not found' });
    }

    const financialYear = fyResult.rows[0];
    const settings = await getComplianceSettings(clientId);
    const months = generateMonths(financialYear.year_start, financialYear.year_end);
    let filteredMonths = months;

    if (returnPeriod) {
      filteredMonths = filteredMonths.filter((month) => month.period === returnPeriod);
    }

    if (start_date) {
      const startBoundary = new Date(start_date);
      if (!Number.isNaN(startBoundary.getTime())) {
        filteredMonths = filteredMonths.filter((month) => {
          const monthDate = new Date(month.year, month.month - 1, 1);
          return monthDate >= startBoundary;
        });
      }
    }

    if (end_date) {
      const endBoundary = new Date(end_date);
      if (!Number.isNaN(endBoundary.getTime())) {
        filteredMonths = filteredMonths.filter((month) => {
          const monthDate = new Date(month.year, month.month - 1, 1);
          return monthDate <= endBoundary;
        });
      }
    }

    const returnPeriods = filteredMonths.map((month) => month.period);

    if (returnPeriods.length === 0) {
      return res.json({
        data: {
          complianceStatus: [],
          pendingActions: [],
          summary: {
            gstr1Filed: 0,
            gstr1Pending: 0,
            gstr3bFiled: 0,
            gstr3bPending: 0,
            imsAvailable: 0,
            imsPending: 0,
            imsAccepted: 0,
            imsRejected: 0,
            totalMonths: 0,
          },
        },
      });
    }

    // Run all queries in parallel (7 queries total instead of period-wise loops)
    const [gstr1Result, gstr2bResult, gstr3bResult, booksSalesResult, booksPurchasesResult, imsByPeriodResult, filingSummaryResult] = await Promise.all([
      // GSTR-1 aggregated by return_period
      pool.query(
        `SELECT return_period, COUNT(*) as count, MAX(filing_date) as filing_date, MAX(arn) as arn 
         FROM gstr1_data 
         WHERE client_id = $1 AND financial_year_id = $2 AND return_period = ANY($3)
         GROUP BY return_period`,
        [clientId, financialYearId, returnPeriods]
      ),
      // GSTR-2B aggregated by return_period
      pool.query(
        `SELECT return_period, COUNT(*) as count, MAX(generated_date) as generated_date 
         FROM gstr2b_data 
         WHERE client_id = $1 AND financial_year_id = $2 AND return_period = ANY($3)
         GROUP BY return_period`,
        [clientId, financialYearId, returnPeriods]
      ),
      // GSTR-3B data (one row per period)
      pool.query(
        `SELECT * FROM gstr3b_data 
         WHERE client_id = $1 AND financial_year_id = $2 AND return_period = ANY($3)`,
        [clientId, financialYearId, returnPeriods]
      ),
      // Books sales aggregated by return_period
      pool.query(
        `SELECT return_period, COUNT(*) as count 
                , MAX(created_at) as last_uploaded_at
         FROM books_sales
         WHERE client_id = $1 AND financial_year_id = $2 AND return_period = ANY($3)
         GROUP BY return_period`,
        [clientId, financialYearId, returnPeriods]
      ),
      // Books purchases aggregated by return_period
      pool.query(
        `SELECT return_period, COUNT(*) as count 
                , MAX(created_at) as last_uploaded_at
         FROM books_purchases 
         WHERE client_id = $1 AND financial_year_id = $2 AND return_period = ANY($3)
         GROUP BY return_period`,
        [clientId, financialYearId, returnPeriods]
      ),
      // IMS effective status aggregated by return_period
      pool.query(
        `WITH ims_raw AS (
           SELECT
             g.return_period,
             CASE
               WHEN ia.action_status IS NOT NULL THEN ia.action_status
               WHEN LOWER(REGEXP_REPLACE(COALESCE(g.ims_status, ''), '[^a-z]', '', 'g')) IN ('accepted', 'accept', 'a') THEN 'ACCEPTED'
               WHEN LOWER(REGEXP_REPLACE(COALESCE(g.ims_status, ''), '[^a-z]', '', 'g')) IN ('rejected', 'reject', 'r') THEN 'REJECTED'
               WHEN LOWER(REGEXP_REPLACE(COALESCE(g.ims_status, ''), '[^a-z]', '', 'g')) IN ('pending', 'p') THEN 'PENDING'
               WHEN LOWER(REGEXP_REPLACE(COALESCE(g.ims_status, ''), '[^a-z]', '', 'g')) IN ('noaction', 'none', 'na', 'noresponse') THEN 'NO_ACTION'
               ELSE 'NO_ACTION'
             END AS normalized_status,
             (
               LOWER(COALESCE(g3.filing_status, '')) = 'filed'
               OR g3.filing_date IS NOT NULL
               OR g3.arn IS NOT NULL
             ) AS gstr3b_filed
           FROM gstr2b_data g
           LEFT JOIN ims_actions ia
             ON ia.client_id = g.client_id
            AND ia.financial_year_id = g.financial_year_id
            AND ia.gstr2b_id = g.id
           LEFT JOIN gstr3b_data g3
             ON g3.client_id = g.client_id
            AND g3.financial_year_id = g.financial_year_id
            AND g3.return_period = g.return_period
           WHERE g.client_id = $1
             AND g.financial_year_id = $2
             AND g.return_period = ANY($3)
         ),
         ims_effective AS (
           SELECT
             return_period,
             CASE
               WHEN normalized_status IN ('NO_ACTION', 'PENDING') AND gstr3b_filed THEN 'DEEMED_ACCEPTED'
               ELSE normalized_status
             END AS effective_status
           FROM ims_raw
         )
         SELECT
           return_period,
           COUNT(*)::int AS total_count,
           COUNT(*) FILTER (WHERE effective_status = 'ACCEPTED')::int AS accepted_count,
           COUNT(*) FILTER (WHERE effective_status = 'REJECTED')::int AS rejected_count,
           COUNT(*) FILTER (WHERE effective_status = 'PENDING')::int AS pending_count,
           COUNT(*) FILTER (WHERE effective_status = 'NO_ACTION')::int AS no_action_count,
           COUNT(*) FILTER (WHERE effective_status = 'DEEMED_ACCEPTED')::int AS deemed_accepted_count
         FROM ims_effective
         GROUP BY return_period`,
        [clientId, financialYearId, returnPeriods]
      ),
      // Manual/portal filing summary (if present)
      pool.query(
        `SELECT
           return_period,
           return_type,
           filing_status,
           filed_date,
           due_date,
           arn,
           source,
           synced_at
         FROM gst_filing_summary
         WHERE client_id = $1
           AND financial_year_id = $2
           AND return_period = ANY($3)`,
        [clientId, financialYearId, returnPeriods]
      ),
    ]);

    const overridesResult = await pool.query(
      `SELECT
         id,
         return_period,
         module_key,
         override_status,
         reason,
         requested_at,
         approval_status
       FROM compliance_status_overrides
       WHERE client_id = $1
         AND financial_year_id = $2
         AND return_period = ANY($3)
         AND is_active = TRUE
         AND approval_status = 'APPROVED'
       ORDER BY requested_at DESC, id DESC`,
      [clientId, financialYearId, returnPeriods]
    );

    // Index results by return_period for O(1) lookup
    const gstr1Map = new Map(gstr1Result.rows.map(r => [r.return_period, r]));
    const gstr2bMap = new Map(gstr2bResult.rows.map(r => [r.return_period, r]));
    const gstr3bMap = new Map(gstr3bResult.rows.map(r => [r.return_period, r]));
    const booksSalesMap = new Map(booksSalesResult.rows.map(r => [r.return_period, r]));
    const booksPurchasesMap = new Map(booksPurchasesResult.rows.map(r => [r.return_period, r]));
    const imsMap = new Map(imsByPeriodResult.rows.map(r => [r.return_period, r]));
    const filingSummaryMap = new Map();
    for (const row of filingSummaryResult.rows || []) {
      const returnType = normalizeFilingReturnType(row.return_type);
      if (!returnType) continue;
      filingSummaryMap.set(`${row.return_period}:${returnType}`, row);
    }
    const overrideMap = new Map();
    for (const overrideRow of overridesResult.rows || []) {
      const moduleKey = normalizeModuleKey(overrideRow.module_key);
      const returnPeriodKey = String(overrideRow.return_period || '');
      if (!moduleKey || !returnPeriodKey) continue;
      const mapKey = `${returnPeriodKey}:${moduleKey}`;
      if (!overrideMap.has(mapKey)) {
        overrideMap.set(mapKey, overrideRow);
      }
    }

    const complianceStatus = [];

    for (const month of filteredMonths) {
      const returnPeriod = month.period;
      
      const gstr1 = gstr1Map.get(returnPeriod);
      const gstr2b = gstr2bMap.get(returnPeriod);
      const gstr3bData = gstr3bMap.get(returnPeriod);
      const booksSales = booksSalesMap.get(returnPeriod);
      const booksPurchases = booksPurchasesMap.get(returnPeriod);
      const imsData = imsMap.get(returnPeriod);

      const gstr1Count = gstr1 ? parseInt(gstr1.count, 10) : 0;
      const gstr2bCount = gstr2b ? parseInt(gstr2b.count, 10) : 0;
      const salesCount = booksSales ? parseInt(booksSales.count, 10) : 0;
      const purchasesCount = booksPurchases ? parseInt(booksPurchases.count, 10) : 0;
      const imsTotal = imsData ? parseInt(imsData.total_count, 10) : 0;
      const imsAccepted = imsData ? parseInt(imsData.accepted_count, 10) : 0;
      const imsRejected = imsData ? parseInt(imsData.rejected_count, 10) : 0;
      const imsPending = imsData ? parseInt(imsData.pending_count, 10) : 0;
      const imsNoAction = imsData ? parseInt(imsData.no_action_count, 10) : 0;
      const imsDeemedAccepted = imsData ? parseInt(imsData.deemed_accepted_count, 10) : 0;
      let imsStatus = 'Not Available';
      if (imsTotal > 0) {
        if (imsPending + imsNoAction > 0) {
          imsStatus = 'Pending';
        } else if (imsRejected > 0 && imsAccepted + imsDeemedAccepted === 0) {
          imsStatus = 'Rejected';
        } else if (imsRejected > 0) {
          imsStatus = 'Partially Rejected';
        } else if (imsDeemedAccepted > 0 && imsAccepted === 0) {
          imsStatus = 'Deemed Accepted';
        } else {
          imsStatus = 'Accepted';
        }
      }

      const dueDates = getDueDate(returnPeriod, settings);
      const gstr1FilingSummary = filingSummaryMap.get(`${returnPeriod}:GSTR1`) || null;
      const gstr3bFilingSummary = filingSummaryMap.get(`${returnPeriod}:GSTR3B`) || null;

      const gstr1FiledFromRaw = Boolean(gstr1?.filing_date || gstr1?.arn);
      const gstr3bFiledFromRaw = Boolean(
        gstr3bData &&
        (
          String(gstr3bData.filing_status || '').toLowerCase() === 'filed' ||
          gstr3bData.filing_date ||
          gstr3bData.arn
        )
      );
      const gstr1FilingStatus = gstr1FilingSummary
        ? normalizeFilingStatus(gstr1FilingSummary.filing_status, 'NOT_FILED')
        : (gstr1FiledFromRaw ? 'FILED' : 'NOT_FILED');
      const gstr3bFilingStatus = gstr3bFilingSummary
        ? normalizeFilingStatus(gstr3bFilingSummary.filing_status, 'NOT_FILED')
        : (gstr3bFiledFromRaw ? 'FILED' : 'NOT_FILED');

      const gstr1Filed = filingStatusIndicatesFiled(gstr1FilingStatus);
      const gstr3bFiled = filingStatusIndicatesFiled(gstr3bFilingStatus);

      const statusRow = {
        month: month.label,
        returnPeriod,
        dueDate: {
          gstr1: parseIsoDateValue(gstr1FilingSummary?.due_date) || dueDates.gstr1,
          gstr3b: parseIsoDateValue(gstr3bFilingSummary?.due_date) || dueDates.gstr3b,
          gstr2bExpected: dueDates.gstr2bExpected,
          internal: dueDates.internal,
          applicability: dueDates.applicability,
        },
        gstr1: {
          status: filingStatusToComplianceStatus(gstr1FilingStatus),
          filingStatus: gstr1FilingStatus,
          invoices: gstr1Count,
          arn: normalizeArn(gstr1FilingSummary?.arn) || normalizeArn(gstr1?.arn) || null,
          filedDate: parseIsoDateValue(gstr1FilingSummary?.filed_date) || parseIsoDateValue(gstr1?.filing_date) || null,
          source: gstr1FilingSummary ? normalizeFilingSource(gstr1FilingSummary.source, 'MANUAL') : 'DERIVED_DATA',
          syncedAt: gstr1FilingSummary?.synced_at || null,
        },
        gstr2b: {
          status: gstr2bCount > 0 ? 'Available' : 'Not Available',
          invoices: gstr2bCount,
          generatedDate: gstr2b?.generated_date || null,
        },
        ims: {
          status: imsStatus,
          invoices: imsTotal,
          accepted: imsAccepted,
          rejected: imsRejected,
          pending: imsPending,
          noAction: imsNoAction,
          deemedAccepted: imsDeemedAccepted,
        },
        gstr3b: {
          status: filingStatusToComplianceStatus(gstr3bFilingStatus),
          filingStatus: gstr3bFilingStatus,
          taxPayable: gstr3bData ? 
            parseFloat(gstr3bData.tax_payable_igst || 0) + 
            parseFloat(gstr3bData.tax_payable_cgst || 0) + 
            parseFloat(gstr3bData.tax_payable_sgst || 0) : 0,
          itcClaimed: gstr3bData ?
            parseFloat(gstr3bData.itc_net_igst || 0) +
            parseFloat(gstr3bData.itc_net_cgst || 0) +
            parseFloat(gstr3bData.itc_net_sgst || 0) : 0,
          arn: normalizeArn(gstr3bFilingSummary?.arn) || normalizeArn(gstr3bData?.arn) || null,
          filedDate: parseIsoDateValue(gstr3bFilingSummary?.filed_date) || parseIsoDateValue(gstr3bData?.filing_date) || null,
          source: gstr3bFilingSummary ? normalizeFilingSource(gstr3bFilingSummary.source, 'MANUAL') : 'DERIVED_DATA',
          syncedAt: gstr3bFilingSummary?.synced_at || null,
          gstin: gstr3bData?.gstin || null,
          legalName: gstr3bData?.legal_name || null,
          tradeName: gstr3bData?.trade_name || null,
        },
        booksData: {
          salesCount,
          purchasesCount,
          status: (salesCount > 0 || purchasesCount > 0)
            ? 'Updated' : 'Pending',
          lastUploadedAt: booksSales?.last_uploaded_at || booksPurchases?.last_uploaded_at || null,
        },
      };

      const applyStatusOverride = (moduleKey, target) => {
        const overrideRow = overrideMap.get(`${returnPeriod}:${moduleKey}`);
        if (!overrideRow) return;
        target.status = overrideRow.override_status;
        target.override = {
          id: overrideRow.id,
          reason: overrideRow.reason || null,
          appliedAt: overrideRow.requested_at || null,
        };
      };

      applyStatusOverride('gstr1', statusRow.gstr1);
      applyStatusOverride('gstr2b', statusRow.gstr2b);
      applyStatusOverride('gstr3b', statusRow.gstr3b);
      applyStatusOverride('ims', statusRow.ims);
      applyStatusOverride('books', statusRow.booksData);

      complianceStatus.push(statusRow);
    }

    // Calculate pending actions
    const pendingActions = [];
    const currentDate = new Date();

    complianceStatus.forEach(status => {
      const dueDate = new Date(status.dueDate.gstr3b);
      
      if (status.gstr1.status === 'Pending') {
        pendingActions.push({
          type: 'GSTR-1',
          period: status.returnPeriod,
          action: 'File GSTR-1',
          dueDate: status.dueDate.gstr1,
          priority: dueDate < currentDate ? 'high' : 'medium',
        });
      }
      
      if (status.gstr3b.status === 'Pending') {
        pendingActions.push({
          type: 'GSTR-3B',
          period: status.returnPeriod,
          action: 'File GSTR-3B',
          dueDate: status.dueDate.gstr3b,
          priority: dueDate < currentDate ? 'high' : 'medium',
        });
      }

      if (status.ims?.status === 'Pending') {
        pendingActions.push({
          type: 'IMS',
          period: status.returnPeriod,
          action: 'Review pending IMS documents',
          dueDate: status.dueDate.gstr3b,
          priority: dueDate < currentDate ? 'high' : 'medium',
        });
      }

      if (status.booksData.status === 'Pending') {
        pendingActions.push({
          type: 'Books',
          period: status.returnPeriod,
          action: 'Update Books Data',
          dueDate: null,
          priority: 'low',
        });
      }
    });

    res.json({
      data: {
        complianceStatus,
        pendingActions,
        summary: {
          gstr1Filed: complianceStatus.filter(s => s.gstr1.status === 'Filed').length,
          gstr1Pending: complianceStatus.filter(s => s.gstr1.status === 'Pending').length,
          gstr3bFiled: complianceStatus.filter(s => s.gstr3b.status === 'Filed').length,
          gstr3bPending: complianceStatus.filter(s => s.gstr3b.status === 'Pending').length,
          imsAvailable: complianceStatus.filter(s => (s.ims?.invoices || 0) > 0).length,
          imsPending: complianceStatus.filter(s => s.ims?.status === 'Pending').length,
          imsAccepted: complianceStatus.filter(s => s.ims?.status === 'Accepted' || s.ims?.status === 'Deemed Accepted').length,
          imsRejected: complianceStatus.filter(s => s.ims?.status === 'Rejected' || s.ims?.status === 'Partially Rejected').length,
          totalMonths: filteredMonths.length,
        },
      }
    });
  } catch (error) {
    console.error('Compliance report error:', error);
    res.status(500).json({ message: 'Failed to generate compliance report' });
  }
});

// Filing summary by month (GSTR-1 / GSTR-3B)
router.get('/filing-summary/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const requestedFinancialYearId = toPositiveInt(req.query.financialYearId);
    const { returnPeriod, start_date, end_date } = req.query;

    if (!requestedFinancialYearId) {
      return res.status(400).json({ success: false, message: 'financialYearId is required.' });
    }

    const financialYearResolution = await resolveFinancialYearForClient(pool, clientId, requestedFinancialYearId, {
      returnPeriod,
      start_date,
      end_date,
    });
    if (!financialYearResolution) {
      return res.status(404).json({ success: false, message: 'Financial year not found for selected client.' });
    }
    const financialYear = financialYearResolution.financialYear;
    const financialYearId = financialYear.id;

    const filteredMonths = buildFilteredMonths(financialYear, { returnPeriod, start_date, end_date });
    const returnPeriods = filteredMonths.map((row) => row.period);
    if (returnPeriods.length === 0) {
      return res.json({
        success: true,
        data: {
          financialYearId,
          requestedFinancialYearId,
          financialYearRemapped: financialYearResolution.wasRemapped,
          rows: [],
          summary: {
            totalMonths: 0,
            gstr1Filed: 0,
            gstr1Pending: 0,
            gstr3bFiled: 0,
            gstr3bPending: 0,
          },
        },
      });
    }

    const [summaryResult, gstr1Result, gstr3bResult] = await Promise.all([
      pool.query(
        `SELECT
           return_period,
           return_type,
           filing_status,
           filed_date,
           due_date,
           arn,
           source,
           synced_at,
           updated_at
         FROM gst_filing_summary
         WHERE client_id = $1
           AND financial_year_id = $2
           AND return_period = ANY($3)`,
        [clientId, financialYearId, returnPeriods]
      ),
      pool.query(
        `SELECT
           return_period,
           MAX(filing_date) AS filing_date,
           MAX(arn) AS arn,
           BOOL_OR(
             filing_date IS NOT NULL
             OR NULLIF(TRIM(COALESCE(arn, '')), '') IS NOT NULL
           ) AS is_filed
         FROM gstr1_data
         WHERE client_id = $1
           AND financial_year_id = $2
           AND return_period = ANY($3)
         GROUP BY return_period`,
        [clientId, financialYearId, returnPeriods]
      ),
      pool.query(
        `SELECT
           return_period,
           MAX(filing_date) AS filing_date,
           MAX(arn) AS arn,
           BOOL_OR(
             LOWER(COALESCE(filing_status, '')) = 'filed'
             OR filing_date IS NOT NULL
             OR NULLIF(TRIM(COALESCE(arn, '')), '') IS NOT NULL
           ) AS is_filed
         FROM gstr3b_data
         WHERE client_id = $1
           AND financial_year_id = $2
           AND return_period = ANY($3)
         GROUP BY return_period`,
        [clientId, financialYearId, returnPeriods]
      ),
    ]);

    const summaryMap = new Map();
    for (const row of summaryResult.rows || []) {
      const returnType = normalizeFilingReturnType(row.return_type);
      if (!returnType) continue;
      summaryMap.set(`${row.return_period}:${returnType}`, row);
    }
    const gstr1Map = new Map(gstr1Result.rows.map((row) => [row.return_period, row]));
    const gstr3bMap = new Map(gstr3bResult.rows.map((row) => [row.return_period, row]));

    const rows = filteredMonths.map((month) => {
      const period = month.period;
      const dueDates = getDueDate(period);
      const gstr1Summary = summaryMap.get(`${period}:GSTR1`) || null;
      const gstr3bSummary = summaryMap.get(`${period}:GSTR3B`) || null;
      const gstr1Fallback = gstr1Map.get(period) || null;
      const gstr3bFallback = gstr3bMap.get(period) || null;

      const gstr1Status = gstr1Summary
        ? normalizeFilingStatus(gstr1Summary.filing_status, 'NOT_FILED')
        : (gstr1Fallback?.is_filed ? 'FILED' : 'NOT_FILED');
      const gstr3bStatus = gstr3bSummary
        ? normalizeFilingStatus(gstr3bSummary.filing_status, 'NOT_FILED')
        : (gstr3bFallback?.is_filed ? 'FILED' : 'NOT_FILED');

      const gstr1DueDate = parseIsoDateValue(gstr1Summary?.due_date) || dueDates.gstr1;
      const gstr3bDueDate = parseIsoDateValue(gstr3bSummary?.due_date) || dueDates.gstr3b;

      return {
        month: month.label,
        returnPeriod: period,
        gstr1: {
          filingStatus: gstr1Status,
          status: filingStatusToComplianceStatus(gstr1Status),
          filedDate: parseIsoDateValue(gstr1Summary?.filed_date) || parseIsoDateValue(gstr1Fallback?.filing_date) || null,
          dueDate: gstr1DueDate,
          arn: normalizeArn(gstr1Summary?.arn) || normalizeArn(gstr1Fallback?.arn) || null,
          source: gstr1Summary ? normalizeFilingSource(gstr1Summary.source, 'MANUAL') : 'DERIVED_DATA',
          syncedAt: gstr1Summary?.synced_at || null,
          updatedAt: gstr1Summary?.updated_at || null,
        },
        gstr3b: {
          filingStatus: gstr3bStatus,
          status: filingStatusToComplianceStatus(gstr3bStatus),
          filedDate: parseIsoDateValue(gstr3bSummary?.filed_date) || parseIsoDateValue(gstr3bFallback?.filing_date) || null,
          dueDate: gstr3bDueDate,
          arn: normalizeArn(gstr3bSummary?.arn) || normalizeArn(gstr3bFallback?.arn) || null,
          source: gstr3bSummary ? normalizeFilingSource(gstr3bSummary.source, 'MANUAL') : 'DERIVED_DATA',
          syncedAt: gstr3bSummary?.synced_at || null,
          updatedAt: gstr3bSummary?.updated_at || null,
        },
      };
    });

    res.json({
      success: true,
      data: {
        financialYearId,
        requestedFinancialYearId,
        financialYearRemapped: financialYearResolution.wasRemapped,
        rows,
        summary: {
          totalMonths: rows.length,
          gstr1Filed: rows.filter((row) => filingStatusIndicatesFiled(row.gstr1.filingStatus)).length,
          gstr1Pending: rows.filter((row) => !filingStatusIndicatesFiled(row.gstr1.filingStatus)).length,
          gstr3bFiled: rows.filter((row) => filingStatusIndicatesFiled(row.gstr3b.filingStatus)).length,
          gstr3bPending: rows.filter((row) => !filingStatusIndicatesFiled(row.gstr3b.filingStatus)).length,
        },
      },
    });
  } catch (error) {
    console.error('Filing summary fetch error:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch filing summary.' });
  }
});

// Manual filing-summary edits are disabled. Use GST portal fetch as primary source.
router.put('/filing-summary/:clientId', async (_req, res) => {
  return res.status(405).json({
    success: false,
    message: 'Manual filing summary updates are disabled. Use "Fetch From GST Portal".',
  });
});

// Fetch filing summary from GST portal public filing-status endpoint.
router.post('/filing-summary/:clientId/fetch-portal', async (req, res) => {
  const db = await pool.connect();
  try {
    const { clientId } = req.params;
    const requestedFinancialYearId = toPositiveInt(req.body?.financialYearId || req.query?.financialYearId);
    const returnPeriod = req.body?.returnPeriod || req.query?.returnPeriod || null;
    const start_date = req.body?.start_date || req.query?.start_date || null;
    const end_date = req.body?.end_date || req.query?.end_date || null;
    const actorId = toPositiveInt(req.user?.id);

    if (!requestedFinancialYearId) {
      return res.status(400).json({ success: false, message: 'financialYearId is required.' });
    }

    const financialYearResolution = await resolveFinancialYearForClient(db, clientId, requestedFinancialYearId, {
      returnPeriod,
      start_date,
      end_date,
    });
    if (!financialYearResolution) {
      return res.status(404).json({ success: false, message: 'Financial year not found for selected client.' });
    }

    const financialYear = financialYearResolution.financialYear;
    const financialYearId = financialYear.id;
    const filteredMonths = buildFilteredMonths(financialYear, { returnPeriod, start_date, end_date });
    const returnPeriods = filteredMonths.map((row) => row.period);
    if (returnPeriods.length === 0) {
      return res.json({
        success: true,
        message: 'No periods matched filters.',
        data: {
          financialYearId,
          requestedFinancialYearId,
          financialYearRemapped: financialYearResolution.wasRemapped,
          upserted: 0,
          entries: 0,
        },
      });
    }

    const headerGstin = String(req.headers['x-selected-gstin'] || '').trim().toUpperCase();
    const payloadGstin = String(req.body?.gstin || req.query?.gstin || '').trim().toUpperCase();
    let selectedGstin = normalizeArn(payloadGstin) || normalizeArn(headerGstin);
    if (!selectedGstin) {
      const gstinResult = await db.query(
        `SELECT gstin
         FROM client_gstins
         WHERE client_id = $1
         ORDER BY is_primary DESC, id ASC
         LIMIT 1`,
        [clientId]
      );
      selectedGstin = normalizeArn(gstinResult.rows[0]?.gstin);
    }
    if (!selectedGstin) {
      const clientResult = await db.query(`SELECT gstin FROM clients WHERE id = $1 LIMIT 1`, [clientId]);
      selectedGstin = normalizeArn(clientResult.rows[0]?.gstin);
    }
    if (!selectedGstin || !/^[0-9A-Z]{15}$/.test(selectedGstin)) {
      return res.status(400).json({
        success: false,
        message: 'No valid GSTIN found for selected entity. Please configure entity GSTIN first.',
      });
    }

    const fyStartYear = parsePortalFyStartYear(financialYear);
    if (!fyStartYear) {
      return res.status(400).json({
        success: false,
        message: 'Unable to derive financial year start for GST portal fetch.',
      });
    }

    const portalResult = await fetchPortalReturnStatusRowsViaPlaywright(selectedGstin, fyStartYear, {
      timeoutMs: PORTAL_PLAYWRIGHT_TIMEOUT_MS,
      maxAttempts: PORTAL_MAX_RETRY_ATTEMPTS,
    });
    const portalRows = Array.isArray(portalResult?.rows) ? portalResult.rows : [];
    const validPeriodsSet = new Set(returnPeriods);
    const portalEntries = extractPortalFilingEntries(portalRows, fyStartYear, validPeriodsSet);

    const mergedMap = new Map();
    for (const period of returnPeriods) {
      const dueDates = getDueDate(period);
      mergedMap.set(`${period}:GSTR1`, {
        returnPeriod: period,
        returnType: 'GSTR1',
        filingStatus: 'NOT_FILED',
        filedDate: null,
        dueDate: dueDates.gstr1,
        arn: null,
        source: 'GST_PORTAL',
        rawData: null,
      });
      mergedMap.set(`${period}:GSTR3B`, {
        returnPeriod: period,
        returnType: 'GSTR3B',
        filingStatus: 'NOT_FILED',
        filedDate: null,
        dueDate: dueDates.gstr3b,
        arn: null,
        source: 'GST_PORTAL',
        rawData: null,
      });
    }
    for (const entry of portalEntries) {
      const dueDates = getDueDate(entry.returnPeriod);
      mergedMap.set(`${entry.returnPeriod}:${entry.returnType}`, {
        returnPeriod: entry.returnPeriod,
        returnType: entry.returnType,
        filingStatus: entry.filingStatus,
        filedDate: entry.filedDate,
        dueDate: entry.returnType === 'GSTR1' ? dueDates.gstr1 : dueDates.gstr3b,
        arn: entry.arn,
        source: normalizeFilingSource(entry.source, 'GST_PORTAL'),
        rawData: entry.rawData,
      });
    }

    const entries = Array.from(mergedMap.values());

    await db.query('BEGIN');
    const upserted = await upsertFilingSummaryEntries(db, clientId, financialYearId, actorId, entries);
    await db.query('COMMIT');

    await logGstActivity({
      clientId,
      financialYearId,
      moduleKey: 'gstr1',
      actionType: 'filing_summary_portal_fetch',
      severity: 'info',
      entityType: 'filing_summary',
      entityIds: returnPeriods,
      details: {
        gstin: selectedGstin,
        method: 'PLAYWRIGHT',
        requestedFinancialYearId,
        financialYearRemapped: financialYearResolution.wasRemapped,
        financialYearRemapReason: financialYearResolution.reason,
        attempts: toPositiveInt(portalResult?.attemptsUsed) || 1,
        portalRows: portalRows.length,
        mappedRows: portalEntries.length,
        defaultsApplied: entries.length - portalEntries.length,
        upserted,
      },
      createdBy: actorId,
    });

    return res.json({
      success: true,
      message: `Fetched filing summary from GST portal for ${selectedGstin}.`,
      data: {
        financialYearId,
        requestedFinancialYearId,
        financialYearRemapped: financialYearResolution.wasRemapped,
        gstin: selectedGstin,
        periods: returnPeriods.length,
        method: 'PLAYWRIGHT',
        attempts: toPositiveInt(portalResult?.attemptsUsed) || 1,
        portalRows: portalRows.length,
        mappedRows: portalEntries.length,
        defaultsApplied: entries.length - portalEntries.length,
        entries: entries.length,
        upserted,
      },
    });
  } catch (error) {
    try {
      await db.query('ROLLBACK');
    } catch (_rollbackError) {
      // ignore rollback errors when transaction was not started
    }
    const message = buildPortalFetchFailureMessage(error);
    console.error('Filing summary portal fetch error:', error);
    return res.status(500).json({ success: false, message });
  } finally {
    db.release();
  }
});

// Rebuild filing summary from imported GSTR-1/GSTR-3B data (no portal API needed)
router.post('/filing-summary/:clientId/rebuild', async (req, res) => {
  const db = await pool.connect();
  try {
    const { clientId } = req.params;
    const requestedFinancialYearId = toPositiveInt(req.body?.financialYearId || req.query?.financialYearId);
    const returnPeriod = req.body?.returnPeriod || req.query?.returnPeriod || null;
    const start_date = req.body?.start_date || req.query?.start_date || null;
    const end_date = req.body?.end_date || req.query?.end_date || null;
    const overwrite = Boolean(req.body?.overwrite);
    const actorId = toPositiveInt(req.user?.id);

    if (!requestedFinancialYearId) {
      return res.status(400).json({ success: false, message: 'financialYearId is required.' });
    }

    const financialYearResolution = await resolveFinancialYearForClient(db, clientId, requestedFinancialYearId, {
      returnPeriod,
      start_date,
      end_date,
    });
    if (!financialYearResolution) {
      return res.status(404).json({ success: false, message: 'Financial year not found for selected client.' });
    }
    const financialYear = financialYearResolution.financialYear;
    const financialYearId = financialYear.id;

    const filteredMonths = buildFilteredMonths(financialYear, { returnPeriod, start_date, end_date });
    const returnPeriods = filteredMonths.map((row) => row.period);
    if (returnPeriods.length === 0) {
      return res.json({
        success: true,
        message: 'No periods matched filters.',
        data: {
          financialYearId,
          requestedFinancialYearId,
          financialYearRemapped: financialYearResolution.wasRemapped,
          upserted: 0,
          skipped: 0,
        },
      });
    }

    const [existingResult, gstr1Result, gstr3bResult] = await Promise.all([
      db.query(
        `SELECT return_period, return_type
         FROM gst_filing_summary
         WHERE client_id = $1
           AND financial_year_id = $2
           AND return_period = ANY($3)`,
        [clientId, financialYearId, returnPeriods]
      ),
      db.query(
        `SELECT
           return_period,
           MAX(filing_date) AS filing_date,
           MAX(arn) AS arn,
           BOOL_OR(
             filing_date IS NOT NULL
             OR NULLIF(TRIM(COALESCE(arn, '')), '') IS NOT NULL
           ) AS is_filed
         FROM gstr1_data
         WHERE client_id = $1
           AND financial_year_id = $2
           AND return_period = ANY($3)
         GROUP BY return_period`,
        [clientId, financialYearId, returnPeriods]
      ),
      db.query(
        `SELECT
           return_period,
           MAX(filing_date) AS filing_date,
           MAX(arn) AS arn,
           BOOL_OR(
             LOWER(COALESCE(filing_status, '')) = 'filed'
             OR filing_date IS NOT NULL
             OR NULLIF(TRIM(COALESCE(arn, '')), '') IS NOT NULL
           ) AS is_filed
         FROM gstr3b_data
         WHERE client_id = $1
           AND financial_year_id = $2
           AND return_period = ANY($3)
         GROUP BY return_period`,
        [clientId, financialYearId, returnPeriods]
      ),
    ]);

    const existingSet = new Set(
      existingResult.rows.map((row) => `${row.return_period}:${normalizeFilingReturnType(row.return_type)}`)
    );
    const gstr1Map = new Map(gstr1Result.rows.map((row) => [row.return_period, row]));
    const gstr3bMap = new Map(gstr3bResult.rows.map((row) => [row.return_period, row]));

    await db.query('BEGIN');
    let upserted = 0;
    let skipped = 0;

    for (const month of filteredMonths) {
      const period = month.period;
      const dueDates = getDueDate(period);
      const targets = [
        { returnType: 'GSTR1', fallback: gstr1Map.get(period) || null, dueDate: dueDates.gstr1 },
        { returnType: 'GSTR3B', fallback: gstr3bMap.get(period) || null, dueDate: dueDates.gstr3b },
      ];

      for (const target of targets) {
        const key = `${period}:${target.returnType}`;
        if (!overwrite && existingSet.has(key)) {
          skipped += 1;
          continue;
        }

        const isFiled = Boolean(target.fallback?.is_filed);
        const filingStatus = isFiled ? 'FILED' : 'NOT_FILED';
        const filedDate = isFiled ? parseIsoDateValue(target.fallback?.filing_date) : null;
        const arn = isFiled ? normalizeArn(target.fallback?.arn) : null;

        const result = await db.query(
          `INSERT INTO gst_filing_summary (
             client_id,
             financial_year_id,
             return_period,
             return_type,
             filing_status,
             filed_date,
             due_date,
             arn,
             source,
             raw_data,
             synced_at,
             created_by,
             updated_at
           )
           VALUES ($1, $2, $3, $4, $5, $6::date, $7::date, $8, 'DERIVED_DATA', NULL, CURRENT_TIMESTAMP, $9, CURRENT_TIMESTAMP)
           ON CONFLICT (client_id, financial_year_id, return_period, return_type)
           DO UPDATE SET
             filing_status = EXCLUDED.filing_status,
             filed_date = EXCLUDED.filed_date,
             due_date = EXCLUDED.due_date,
             arn = EXCLUDED.arn,
             source = EXCLUDED.source,
             synced_at = CURRENT_TIMESTAMP,
             created_by = EXCLUDED.created_by,
             updated_at = CURRENT_TIMESTAMP`,
          [clientId, financialYearId, period, target.returnType, filingStatus, filedDate, target.dueDate, arn, actorId]
        );
        upserted += result.rowCount || 0;
      }
    }

    await db.query('COMMIT');

    await logGstActivity({
      clientId,
      financialYearId,
      moduleKey: 'gstr3b',
      actionType: 'filing_summary_rebuild',
      severity: 'info',
      entityType: 'filing_summary',
      entityIds: returnPeriods,
      details: {
        upserted,
        skipped,
        overwrite,
        requestedFinancialYearId,
        financialYearRemapped: financialYearResolution.wasRemapped,
        financialYearRemapReason: financialYearResolution.reason,
      },
      createdBy: actorId,
    });

    return res.json({
      success: true,
      message: `Filing summary rebuilt for ${returnPeriods.length} period(s).`,
      data: {
        financialYearId,
        requestedFinancialYearId,
        financialYearRemapped: financialYearResolution.wasRemapped,
        upserted,
        skipped,
        periods: returnPeriods.length,
      },
    });
  } catch (error) {
    await db.query('ROLLBACK');
    console.error('Filing summary rebuild error:', error);
    return res.status(500).json({ success: false, message: 'Failed to rebuild filing summary.' });
  } finally {
    db.release();
  }
});

// Get Dashboard Summary
router.get('/dashboard/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId, returnPeriod, start_date, end_date } = req.query;

    if (!financialYearId) {
      return res.status(400).json({ message: 'Financial year is required' });
    }

    const buildPeriodFilter = (params, columnExpr) => {
      let filter = '';
      if (returnPeriod) {
        params.push(returnPeriod);
        filter += ` AND ${columnExpr} = $${params.length}`;
      }
      if (start_date) {
        params.push(start_date);
        filter += ` AND to_date(${columnExpr}, 'MMYYYY') >= $${params.length}::date`;
      }
      if (end_date) {
        params.push(end_date);
        filter += ` AND to_date(${columnExpr}, 'MMYYYY') <= $${params.length}::date`;
      }
      return filter;
    };

    const buildMatchedPeriodFilter = (params, leftExpr, rightExpr) => {
      let filter = '';
      if (returnPeriod) {
        params.push(returnPeriod);
        filter += ` AND ${leftExpr} = $${params.length} AND ${rightExpr} = $${params.length}`;
      }
      if (start_date) {
        params.push(start_date);
        filter += ` AND to_date(${leftExpr}, 'MMYYYY') >= $${params.length}::date`;
        filter += ` AND to_date(${rightExpr}, 'MMYYYY') >= $${params.length}::date`;
      }
      if (end_date) {
        params.push(end_date);
        filter += ` AND to_date(${leftExpr}, 'MMYYYY') <= $${params.length}::date`;
        filter += ` AND to_date(${rightExpr}, 'MMYYYY') <= $${params.length}::date`;
      }
      return filter;
    };

    const gstr1Params = [clientId, financialYearId];
    const gstr1PeriodFilter = buildPeriodFilter(gstr1Params, 'g.return_period');

    const gstr2bParams = [clientId, financialYearId];
    const gstr2bPeriodFilter = buildPeriodFilter(gstr2bParams, 'g.return_period');

    const booksSalesParams = [clientId, financialYearId];
    const booksSalesPeriodFilter = buildPeriodFilter(booksSalesParams, 'b.return_period');

    const booksPurchasesParams = [clientId, financialYearId];
    const booksPurchasesPeriodFilter = buildPeriodFilter(booksPurchasesParams, 'b.return_period');

    const gstr3bParams = [clientId, financialYearId];
    const gstr3bPeriodFilter = buildPeriodFilter(gstr3bParams, 'g.return_period');

    const imsParams = [clientId, financialYearId];
    const imsPeriodFilter = buildPeriodFilter(imsParams, 'g.return_period');

    const creditLedgerParams = [clientId, financialYearId];
    const creditLedgerFilter = buildPeriodFilter(creditLedgerParams, 'c.tax_period');
    const cashLedgerParams = [clientId, financialYearId];
    const cashLedgerFilter = buildPeriodFilter(cashLedgerParams, 'c.tax_period');
    const liabilityLedgerParams = [clientId, financialYearId];
    const liabilityLedgerFilter = buildPeriodFilter(liabilityLedgerParams, 'l.tax_period');

    const matchedSalesParams = [clientId, financialYearId];
    const matchedSalesPeriodFilter = buildMatchedPeriodFilter(
      matchedSalesParams,
      'g.return_period',
      'b.return_period'
    );

    const matchedPurchasesParams = [clientId, financialYearId];
    const matchedPurchasesPeriodFilter = buildMatchedPeriodFilter(
      matchedPurchasesParams,
      'g.return_period',
      'b.return_period'
    );

    // Run all queries in parallel (11 queries simultaneously instead of sequentially)
    const [
      gstr1Count,
      gstr2bCount,
      booksSalesCount,
      booksPurchasesCount,
      gstr3bCount,
      matchedSales,
      matchedPurchases,
      imsSummary,
      creditLedgerSummary,
      cashLedgerSummary,
      liabilityLedgerSummary,
    ] = await Promise.all([
      pool.query(
        `SELECT COUNT(*) as count,
                COALESCE(SUM(taxable_value), 0) as total,
                COALESCE(SUM(igst + cgst + sgst + cess), 0) as tax
         FROM gstr1_data g
         WHERE g.client_id = $1 AND g.financial_year_id = $2${gstr1PeriodFilter}`,
        gstr1Params
      ),
      pool.query(
        `SELECT COUNT(*) as count, COALESCE(SUM(taxable_value), 0) as total,
                COALESCE(SUM(CASE WHEN itc_availability IN ('Y', 'Yes', 'Available') THEN igst + cgst + sgst ELSE 0 END), 0) as itc
         FROM gstr2b_data g
         WHERE g.client_id = $1 AND g.financial_year_id = $2${gstr2bPeriodFilter}`,
        gstr2bParams
      ),
      pool.query(
        `SELECT COUNT(*) as count, COALESCE(SUM(taxable_value), 0) as total
         FROM books_sales b
         WHERE b.client_id = $1 AND b.financial_year_id = $2${booksSalesPeriodFilter}`,
        booksSalesParams
      ),
      pool.query(
        `SELECT COUNT(*) as count, COALESCE(SUM(taxable_value), 0) as total
         FROM books_purchases b
         WHERE b.client_id = $1 AND b.financial_year_id = $2${booksPurchasesPeriodFilter}`,
        booksPurchasesParams
      ),
      pool.query(
        `SELECT COUNT(*) as count,
                COALESCE(SUM(tax_payable_igst + tax_payable_cgst + tax_payable_sgst), 0) as tax_payable
         FROM gstr3b_data g
         WHERE g.client_id = $1 AND g.financial_year_id = $2${gstr3bPeriodFilter}`,
        gstr3bParams
      ),
      // Reconciliation stats
      pool.query(
        `SELECT COUNT(*) as count FROM gstr1_data g
         INNER JOIN books_sales b ON 
           UPPER(REGEXP_REPLACE(g.invoice_number, '[^A-Z0-9]', '', 'gi')) = 
           UPPER(REGEXP_REPLACE(b.invoice_number, '[^A-Z0-9]', '', 'gi'))
           AND ABS(g.taxable_value - b.taxable_value) <= 1
         WHERE g.client_id = $1 AND g.financial_year_id = $2
           AND b.client_id = $1 AND b.financial_year_id = $2${matchedSalesPeriodFilter}`,
        matchedSalesParams
      ),
      pool.query(
        `SELECT COUNT(*) as count FROM gstr2b_data g
         INNER JOIN books_purchases b ON 
           UPPER(REPLACE(g.supplier_gstin, ' ', '')) = UPPER(REPLACE(b.supplier_gstin, ' ', ''))
           AND UPPER(REGEXP_REPLACE(g.invoice_number, '[^A-Z0-9]', '', 'gi')) = 
               UPPER(REGEXP_REPLACE(b.invoice_number, '[^A-Z0-9]', '', 'gi'))
           AND ABS(g.taxable_value - b.taxable_value) <= 1
         WHERE g.client_id = $1 AND g.financial_year_id = $2
           AND b.client_id = $1 AND b.financial_year_id = $2${matchedPurchasesPeriodFilter}`,
        matchedPurchasesParams
      ),
      pool.query(
        `WITH ims_raw AS (
           SELECT
             CASE
               WHEN ia.action_status IS NOT NULL THEN ia.action_status
               WHEN LOWER(REGEXP_REPLACE(COALESCE(g.ims_status, ''), '[^a-z]', '', 'g')) IN ('accepted', 'accept', 'a') THEN 'ACCEPTED'
               WHEN LOWER(REGEXP_REPLACE(COALESCE(g.ims_status, ''), '[^a-z]', '', 'g')) IN ('rejected', 'reject', 'r') THEN 'REJECTED'
               WHEN LOWER(REGEXP_REPLACE(COALESCE(g.ims_status, ''), '[^a-z]', '', 'g')) IN ('pending', 'p') THEN 'PENDING'
               WHEN LOWER(REGEXP_REPLACE(COALESCE(g.ims_status, ''), '[^a-z]', '', 'g')) IN ('noaction', 'none', 'na', 'noresponse') THEN 'NO_ACTION'
               ELSE 'NO_ACTION'
             END AS normalized_status,
             (
               LOWER(COALESCE(g3.filing_status, '')) = 'filed'
               OR g3.filing_date IS NOT NULL
               OR g3.arn IS NOT NULL
             ) AS gstr3b_filed
           FROM gstr2b_data g
           LEFT JOIN ims_actions ia
             ON ia.client_id = g.client_id
            AND ia.financial_year_id = g.financial_year_id
            AND ia.gstr2b_id = g.id
           LEFT JOIN gstr3b_data g3
             ON g3.client_id = g.client_id
            AND g3.financial_year_id = g.financial_year_id
            AND g3.return_period = g.return_period
           WHERE g.client_id = $1 AND g.financial_year_id = $2${imsPeriodFilter}
         ),
         ims_effective AS (
           SELECT
             CASE
               WHEN normalized_status IN ('NO_ACTION', 'PENDING') AND gstr3b_filed THEN 'DEEMED_ACCEPTED'
               ELSE normalized_status
             END AS effective_status
           FROM ims_raw
         )
         SELECT
           COUNT(*)::int AS total_records,
           COUNT(*) FILTER (WHERE effective_status = 'ACCEPTED')::int AS accepted_count,
           COUNT(*) FILTER (WHERE effective_status = 'REJECTED')::int AS rejected_count,
           COUNT(*) FILTER (WHERE effective_status = 'PENDING')::int AS pending_count,
           COUNT(*) FILTER (WHERE effective_status = 'NO_ACTION')::int AS no_action_count,
           COUNT(*) FILTER (WHERE effective_status = 'DEEMED_ACCEPTED')::int AS deemed_accepted_count
         FROM ims_effective`,
        imsParams
      ),
      pool.query(
        `SELECT
           COUNT(*)::int AS count,
           COALESCE(SUM(credit_total), 0)::numeric AS movement_total,
           COALESCE(MAX(balance_total), 0)::numeric AS closing_total,
           COUNT(*) FILTER (WHERE is_frozen)::int AS frozen_count
         FROM credit_ledger c
         WHERE c.client_id = $1 AND c.financial_year_id = $2${creditLedgerFilter}`,
        creditLedgerParams
      ),
      pool.query(
        `SELECT
           COUNT(*)::int AS count,
           COALESCE(SUM(igst_total_debit + cgst_total_debit + sgst_total_debit + cess_total_debit), 0)::numeric AS movement_total,
           COALESCE(MAX(igst_total_balance + cgst_total_balance + sgst_total_balance + cess_total_balance), 0)::numeric AS closing_total,
           COUNT(*) FILTER (WHERE is_frozen)::int AS frozen_count
         FROM cash_ledger c
         WHERE c.client_id = $1 AND c.financial_year_id = $2${cashLedgerFilter}`,
        cashLedgerParams
      ),
      pool.query(
        `SELECT
           COUNT(*)::int AS count,
           COALESCE(SUM(gstr3b_igst + gstr3b_cgst + gstr3b_sgst + gstr3b_cess), 0)::numeric AS movement_total,
           COALESCE(SUM(diff_igst + diff_cgst + diff_sgst + diff_cess), 0)::numeric AS closing_total,
           COUNT(*) FILTER (WHERE is_frozen)::int AS frozen_count
         FROM liability_ledger l
         WHERE l.client_id = $1 AND l.financial_year_id = $2${liabilityLedgerFilter}`,
        liabilityLedgerParams
      ),
    ]);

    const imsRow = imsSummary.rows[0] || {};
    const imsPendingCount =
      parseInt(imsRow.pending_count || 0, 10) +
      parseInt(imsRow.no_action_count || 0, 10);
    let imsStatus = 'Not Available';
    if (parseInt(imsRow.total_records || 0, 10) > 0) {
      if (imsPendingCount > 0) imsStatus = 'Pending';
      else if (parseInt(imsRow.rejected_count || 0, 10) > 0) imsStatus = 'Rejected';
      else if (parseInt(imsRow.deemed_accepted_count || 0, 10) > 0 && parseInt(imsRow.accepted_count || 0, 10) === 0) {
        imsStatus = 'Deemed Accepted';
      } else imsStatus = 'Accepted';
    }

    const creditLedgerRow = creditLedgerSummary.rows[0] || {};
    const cashLedgerRow = cashLedgerSummary.rows[0] || {};
    const liabilityLedgerRow = liabilityLedgerSummary.rows[0] || {};

    res.json({
      data: {
        gstr1: {
          count: parseInt(gstr1Count.rows[0].count),
          total: parseFloat(gstr1Count.rows[0].total),
          tax: parseFloat(gstr1Count.rows[0].tax),
        },
        gstr2b: {
          count: parseInt(gstr2bCount.rows[0].count),
          total: parseFloat(gstr2bCount.rows[0].total),
          itcAvailable: parseFloat(gstr2bCount.rows[0].itc),
        },
        booksSales: {
          count: parseInt(booksSalesCount.rows[0].count),
          total: parseFloat(booksSalesCount.rows[0].total),
        },
        booksPurchases: {
          count: parseInt(booksPurchasesCount.rows[0].count),
          total: parseFloat(booksPurchasesCount.rows[0].total),
        },
        gstr3b: {
          monthsFiled: parseInt(gstr3bCount.rows[0].count),
          taxPayable: parseFloat(gstr3bCount.rows[0].tax_payable),
        },
        ims: {
          status: imsStatus,
          totalRecords: parseInt(imsRow.total_records || 0, 10),
          accepted: parseInt(imsRow.accepted_count || 0, 10),
          rejected: parseInt(imsRow.rejected_count || 0, 10),
          pending: parseInt(imsRow.pending_count || 0, 10),
          noAction: parseInt(imsRow.no_action_count || 0, 10),
          deemedAccepted: parseInt(imsRow.deemed_accepted_count || 0, 10),
        },
        ledgers: {
          credit: {
            count: parseInt(creditLedgerRow.count || 0, 10),
            movementTotal: parseFloat(creditLedgerRow.movement_total || 0),
            closingTotal: parseFloat(creditLedgerRow.closing_total || 0),
            frozenCount: parseInt(creditLedgerRow.frozen_count || 0, 10),
          },
          cash: {
            count: parseInt(cashLedgerRow.count || 0, 10),
            movementTotal: parseFloat(cashLedgerRow.movement_total || 0),
            closingTotal: parseFloat(cashLedgerRow.closing_total || 0),
            frozenCount: parseInt(cashLedgerRow.frozen_count || 0, 10),
          },
          liability: {
            count: parseInt(liabilityLedgerRow.count || 0, 10),
            movementTotal: parseFloat(liabilityLedgerRow.movement_total || 0),
            closingTotal: parseFloat(liabilityLedgerRow.closing_total || 0),
            frozenCount: parseInt(liabilityLedgerRow.frozen_count || 0, 10),
          },
        },
        reconciliation: {
          salesMatched: parseInt(matchedSales.rows[0].count),
          salesTotal: parseInt(gstr1Count.rows[0].count),
          purchasesMatched: parseInt(matchedPurchases.rows[0].count),
          purchasesTotal: parseInt(gstr2bCount.rows[0].count),
        },
      }
    });
  } catch (error) {
    console.error('Dashboard summary error:', error);
    res.status(500).json({ message: 'Failed to generate dashboard summary' });
  }
});

// Helper function to generate months for a financial year
function generateMonths(startDate, endDate) {
  const months = [];
  const start = new Date(startDate);
  const end = new Date(endDate);
  
  let current = new Date(start);
  
  while (current <= end) {
    const monthNames = ['January', 'February', 'March', 'April', 'May', 'June',
                       'July', 'August', 'September', 'October', 'November', 'December'];
    
    const month = current.getMonth();
    const year = current.getFullYear();
    const period = `${String(month + 1).padStart(2, '0')}${year}`;
    
    months.push({
      label: `${monthNames[month]} ${year}`,
      period,
      month: month + 1,
      year,
    });
    
    current.setMonth(current.getMonth() + 1);
  }
  
  return months;
}

function dateForFollowingMonth(returnPeriod, day) {
  const month = parseInt(returnPeriod.substring(0, 2));
  const year = parseInt(returnPeriod.substring(2));

  let nextMonth = month + 1;
  let nextYear = year;
  if (nextMonth > 12) {
    nextMonth = 1;
    nextYear = year + 1;
  }

  return `${nextYear}-${String(nextMonth).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function isQuarterEndReturnPeriod(returnPeriod) {
  const month = parseInt(String(returnPeriod || '').substring(0, 2), 10);
  return [3, 6, 9, 12].includes(month);
}

// Helper function to get due dates for returns
function getDueDate(returnPeriod, settings = {}) {
  const statutory = settings.statutory || {};
  const internal = settings.internal || {};
  const isQuarterly = settings.filingFrequency === 'quarterly';
  const isQuarterEnd = isQuarterEndReturnPeriod(returnPeriod);
  const gstr1DueDay = isQuarterly
    ? (statutory.quarterlyGstr1DueDay || 13)
    : (statutory.gstr1DueDay || 11);
  const gstr3bDueDay = isQuarterly
    ? (statutory.quarterlyGstr3bDueDay || 22)
    : (statutory.gstr3bDueDay || 20);
  const gstr1InternalDay = isQuarterly
    ? (internal.quarterlyGstr1TargetDay || 11)
    : (internal.gstr1TargetDay || 9);
  const gstr3bInternalDay = isQuarterly
    ? (internal.quarterlyGstr3bTargetDay || 20)
    : (internal.gstr3bTargetDay || 18);
  const gstr2bExpectedDay = statutory.gstr2bExpectedDay || 14;
  const gstr2bInternalDay = internal.gstr2bTargetDay || 14;
  const gstrReturnsApplicable = !isQuarterly || isQuarterEnd;

  return {
    gstr1: gstrReturnsApplicable ? dateForFollowingMonth(returnPeriod, gstr1DueDay) : null,
    gstr3b: gstrReturnsApplicable ? dateForFollowingMonth(returnPeriod, gstr3bDueDay) : null,
    gstr2bExpected: dateForFollowingMonth(returnPeriod, gstr2bExpectedDay),
    internal: {
      gstr1: gstrReturnsApplicable ? dateForFollowingMonth(returnPeriod, gstr1InternalDay) : null,
      gstr3b: gstrReturnsApplicable ? dateForFollowingMonth(returnPeriod, gstr3bInternalDay) : null,
      gstr2b: dateForFollowingMonth(returnPeriod, gstr2bInternalDay),
    },
    applicability: {
      gstr1: gstrReturnsApplicable,
      gstr3b: gstrReturnsApplicable,
    },
  };
}

// ============================================
// COMPLIANCE SETTINGS (per-client)
// ============================================

// Get compliance settings for a client
router.get('/compliance-settings/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const settings = await getComplianceSettings(clientId);
    res.json({ success: true, data: settings });
  } catch (error) {
    console.error('Get compliance settings error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Save compliance settings for a client
router.put('/compliance-settings/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const existing = await getComplianceSettings(clientId);
    const incoming = req.body && typeof req.body === 'object' ? req.body : {};
    const settings = normalizeComplianceSettings({
      ...existing,
      ...incoming,
      statutory: { ...(existing.statutory || {}), ...(incoming.statutory || {}) },
      internal: { ...(existing.internal || {}), ...(incoming.internal || {}) },
      imsApprovalWorkflow: { ...(existing.imsApprovalWorkflow || {}), ...(incoming.imsApprovalWorkflow || {}) },
      complianceOverrideWorkflow: {
        ...(existing.complianceOverrideWorkflow || {}),
        ...(incoming.complianceOverrideWorkflow || {}),
      },
      complianceControl: { ...(existing.complianceControl || {}), ...(incoming.complianceControl || {}) },
      dataQuality: { ...(existing.dataQuality || {}), ...(incoming.dataQuality || {}) },
    });

    await pool.query(
      `INSERT INTO compliance_settings (client_id, settings)
       VALUES ($1, $2)
       ON CONFLICT (client_id) 
       DO UPDATE SET settings = $2, updated_at = CURRENT_TIMESTAMP`,
      [clientId, JSON.stringify(settings)]
    );

    res.json({ success: true, message: 'Settings saved.' });
  } catch (error) {
    console.error('Save compliance settings error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

router.get('/compliance-verifications/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const financialYearId = toPositiveInt(req.query.financialYearId);
    if (!financialYearId) {
      return res.status(400).json({ success: false, message: 'financialYearId is required.' });
    }

    const result = await pool.query(
      `SELECT
         return_period,
         is_verified,
         notes,
         verified_by,
         verified_at,
         unverified_by,
         unverified_at,
         updated_at
       FROM compliance_period_verifications
       WHERE client_id = $1
         AND financial_year_id = $2
       ORDER BY return_period`,
      [clientId, financialYearId]
    );

    res.json({
      success: true,
      data: {
        verifications: result.rows.map((row) => ({
          returnPeriod: row.return_period,
          isVerified: Boolean(row.is_verified),
          notes: row.notes || null,
          verifiedBy: row.verified_by || null,
          verifiedAt: row.verified_at || null,
          unverifiedBy: row.unverified_by || null,
          unverifiedAt: row.unverified_at || null,
          updatedAt: row.updated_at || null,
        })),
      },
    });
  } catch (error) {
    console.error('Get compliance verifications error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

router.put('/compliance-verifications/:clientId/:returnPeriod', async (req, res) => {
  try {
    const { clientId, returnPeriod } = req.params;
    const actorId = toPositiveInt(req.user?.id);
    const financialYearId = toPositiveInt(req.body?.financialYearId);
    const isVerified = req.body?.isVerified === true;
    const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, 1000) : null;

    if (!financialYearId) {
      return res.status(400).json({ success: false, message: 'financialYearId is required.' });
    }
    if (!String(returnPeriod || '').trim()) {
      return res.status(400).json({ success: false, message: 'returnPeriod is required.' });
    }

    const result = await pool.query(
      `INSERT INTO compliance_period_verifications (
         client_id,
         financial_year_id,
         return_period,
         is_verified,
         notes,
         verified_by,
         verified_at,
         unverified_by,
         unverified_at,
         updated_at
       )
       VALUES (
         $1, $2, $3, $4, $5,
         CASE WHEN $4 THEN $6 ELSE NULL END,
         CASE WHEN $4 THEN CURRENT_TIMESTAMP ELSE NULL END,
         CASE WHEN $4 THEN NULL ELSE $6 END,
         CASE WHEN $4 THEN NULL ELSE CURRENT_TIMESTAMP END,
         CURRENT_TIMESTAMP
       )
       ON CONFLICT (client_id, financial_year_id, return_period)
       DO UPDATE SET
         is_verified = EXCLUDED.is_verified,
         notes = EXCLUDED.notes,
         verified_by = CASE WHEN EXCLUDED.is_verified THEN EXCLUDED.verified_by ELSE compliance_period_verifications.verified_by END,
         verified_at = CASE WHEN EXCLUDED.is_verified THEN CURRENT_TIMESTAMP ELSE compliance_period_verifications.verified_at END,
         unverified_by = CASE WHEN EXCLUDED.is_verified THEN compliance_period_verifications.unverified_by ELSE EXCLUDED.unverified_by END,
         unverified_at = CASE WHEN EXCLUDED.is_verified THEN compliance_period_verifications.unverified_at ELSE CURRENT_TIMESTAMP END,
         updated_at = CURRENT_TIMESTAMP
       RETURNING return_period, is_verified, notes, verified_by, verified_at, unverified_by, unverified_at, updated_at`,
      [clientId, financialYearId, returnPeriod, isVerified, notes, actorId]
    );

    await logGstActivity({
      clientId,
      financialYearId,
      moduleKey: 'compliance',
      actionType: isVerified ? 'period_verified' : 'period_verification_removed',
      severity: isVerified ? 'info' : 'warning',
      entityType: 'compliance_period_verification',
      entityIds: [returnPeriod],
      details: { returnPeriod, notes },
      createdBy: actorId,
    });

    const row = result.rows[0] || {};
    res.json({
      success: true,
      message: isVerified ? 'Period marked as verified.' : 'Period verification removed.',
      data: {
        returnPeriod: row.return_period,
        isVerified: Boolean(row.is_verified),
        notes: row.notes || null,
        verifiedBy: row.verified_by || null,
        verifiedAt: row.verified_at || null,
        unverifiedBy: row.unverified_by || null,
        unverifiedAt: row.unverified_at || null,
        updatedAt: row.updated_at || null,
      },
    });
  } catch (error) {
    console.error('Save compliance verification error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Compliance control summary
router.get('/compliance-control/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const financialYearId = toPositiveInt(req.query.financialYearId);
    if (!financialYearId) {
      return res.status(400).json({ success: false, message: 'financialYearId is required.' });
    }

    const settings = await getComplianceSettings(clientId);

    const [imsPendingRes, overridePendingRes, highSeverityRes, qualityRes] = await Promise.all([
      pool.query(
        `SELECT COUNT(*)::int AS count
         FROM ims_action_approval_requests
         WHERE client_id = $1
           AND financial_year_id = $2
           AND approval_status = 'PENDING'`,
        [clientId, financialYearId]
      ),
      pool.query(
        `SELECT COUNT(*)::int AS count
         FROM compliance_status_overrides
         WHERE client_id = $1
           AND financial_year_id = $2
           AND is_active = TRUE
           AND approval_status = 'PENDING'`,
        [clientId, financialYearId]
      ),
      pool.query(
        `SELECT COUNT(*)::int AS count
         FROM gst_activity_log
         WHERE client_id = $1
           AND (financial_year_id IS NULL OR financial_year_id = $2)
           AND severity = 'high'
           AND created_at >= CURRENT_TIMESTAMP - INTERVAL '30 days'`,
        [clientId, financialYearId]
      ),
      pool.query(
        `WITH g1 AS (
           SELECT COUNT(*)::int AS cnt
           FROM gstr1_data
           WHERE client_id = $1
             AND financial_year_id = $2
             AND (
               invoice_number IS NULL OR BTRIM(invoice_number) = ''
               OR party_gstin IS NULL OR LENGTH(BTRIM(party_gstin)) <> 15
             )
         ),
         g2 AS (
           SELECT COUNT(*)::int AS cnt
           FROM gstr2b_data
           WHERE client_id = $1
             AND financial_year_id = $2
             AND (
               invoice_number IS NULL OR BTRIM(invoice_number) = ''
               OR supplier_gstin IS NULL OR LENGTH(BTRIM(supplier_gstin)) <> 15
             )
         ),
         bp AS (
           SELECT COUNT(*)::int AS cnt
           FROM books_purchases
           WHERE client_id = $1
             AND financial_year_id = $2
             AND (
               invoice_number IS NULL OR BTRIM(invoice_number) = ''
               OR supplier_gstin IS NULL OR LENGTH(BTRIM(supplier_gstin)) <> 15
             )
         )
         SELECT
           COALESCE((SELECT cnt FROM g1), 0)
           + COALESCE((SELECT cnt FROM g2), 0)
           + COALESCE((SELECT cnt FROM bp), 0) AS issue_count`,
        [clientId, financialYearId]
      ),
    ]);

    const imsPending = imsPendingRes.rows[0]?.count || 0;
    const overridePending = overridePendingRes.rows[0]?.count || 0;
    const highSeverityEvents = highSeverityRes.rows[0]?.count || 0;
    const qualityIssues = qualityRes.rows[0]?.issue_count || 0;
    const openControls = imsPending + overridePending + qualityIssues;
    const controlHealthScore = Math.max(0, 100 - Math.min(100, openControls * 4 + highSeverityEvents * 6));

    return res.json({
      success: true,
      data: {
        settings,
        summary: {
          imsPendingApprovals: imsPending,
          pendingComplianceOverrides: overridePending,
          qualityIssues,
          highSeverityEvents,
          controlHealthScore,
          openControls,
        },
      },
    });
  } catch (error) {
    console.error('Compliance control summary error:', error);
    return res.status(500).json({ success: false, message: 'Failed to load compliance control summary.' });
  }
});

// List overrides
router.get('/compliance-overrides/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const financialYearId = toPositiveInt(req.query.financialYearId);
    const status = String(req.query.status || '').trim().toUpperCase();
    const moduleKeyFilter = normalizeModuleKey(req.query.moduleKey);

    if (!financialYearId) {
      return res.status(400).json({ success: false, message: 'financialYearId is required.' });
    }

    const params = [clientId, financialYearId];
    let filtersSql = '';
    if (status && status !== 'ALL') {
      const normalizedStatus = normalizeApprovalStatus(status, null);
      if (!normalizedStatus) {
        return res.status(400).json({ success: false, message: 'Invalid status filter.' });
      }
      params.push(normalizedStatus);
      filtersSql += ` AND o.approval_status = $${params.length}`;
    }
    if (moduleKeyFilter) {
      params.push(moduleKeyFilter);
      filtersSql += ` AND o.module_key = $${params.length}`;
    }

    const result = await pool.query(
      `SELECT
         o.id,
         o.client_id,
         o.financial_year_id,
         o.return_period,
         o.module_key,
         o.override_status,
         o.reason,
         o.requested_by,
         o.requested_at,
         o.approval_status,
         o.reviewed_by,
         o.reviewed_at,
         o.reviewer_notes,
         o.is_active,
         COALESCE(ur.name, ur.email, CONCAT('User #', o.requested_by::text)) AS requested_by_name,
         COALESCE(rv.name, rv.email, CONCAT('User #', o.reviewed_by::text)) AS reviewed_by_name
       FROM compliance_status_overrides o
       LEFT JOIN users ur ON ur.id = o.requested_by
       LEFT JOIN users rv ON rv.id = o.reviewed_by
       WHERE o.client_id = $1
         AND o.financial_year_id = $2
         AND o.is_active = TRUE
         ${filtersSql}
       ORDER BY o.requested_at DESC, o.id DESC
       LIMIT 500`,
      params
    );

    return res.json({
      success: true,
      data: {
        rows: result.rows || [],
        total: result.rowCount || 0,
      },
    });
  } catch (error) {
    console.error('Compliance overrides list error:', error);
    return res.status(500).json({ success: false, message: 'Failed to load compliance overrides.' });
  }
});

// Create override (direct or pending approval)
router.post('/compliance-overrides/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const actorId = toPositiveInt(req.user?.id);
    const financialYearId = toPositiveInt(req.body?.financialYearId);
    const returnPeriod = String(req.body?.returnPeriod || '').trim();
    const moduleKey = normalizeModuleKey(req.body?.moduleKey);
    const overrideStatus = normalizeOverrideStatus(req.body?.overrideStatus);
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 1000) : null;

    if (!financialYearId) {
      return res.status(400).json({ success: false, message: 'financialYearId is required.' });
    }
    if (!returnPeriod) {
      return res.status(400).json({ success: false, message: 'returnPeriod is required.' });
    }
    if (!moduleKey) {
      return res.status(400).json({ success: false, message: 'moduleKey must be one of gstr1, gstr2b, gstr3b, ims, books.' });
    }
    if (!overrideStatus) {
      return res.status(400).json({ success: false, message: 'overrideStatus is required.' });
    }
    if (!reason) {
      return res.status(400).json({ success: false, message: 'reason is required for compliance override.' });
    }

    const settings = await getComplianceSettings(clientId);
    const workflow = settings.complianceOverrideWorkflow || {};
    const requiresApproval = workflow.enabled && workflow.requireApproval;
    const approvalStatus = requiresApproval ? 'PENDING' : 'APPROVED';

    const insertResult = await pool.query(
      `INSERT INTO compliance_status_overrides (
         client_id,
         financial_year_id,
         return_period,
         module_key,
         override_status,
         reason,
         requested_by,
         requested_at,
         approval_status,
         reviewed_by,
         reviewed_at,
         reviewer_notes,
         is_active,
         updated_at
       )
       VALUES (
         $1, $2, $3, $4, $5, $6, $7, CURRENT_TIMESTAMP,
         $8,
         CASE WHEN $8 = 'APPROVED' THEN $7 ELSE NULL END,
         CASE WHEN $8 = 'APPROVED' THEN CURRENT_TIMESTAMP ELSE NULL END,
         CASE WHEN $8 = 'APPROVED' THEN 'Auto-approved by policy' ELSE NULL END,
         TRUE,
         CURRENT_TIMESTAMP
       )
       RETURNING id, approval_status`,
      [clientId, financialYearId, returnPeriod, moduleKey, overrideStatus, reason, actorId, approvalStatus]
    );

    const overrideId = insertResult.rows[0]?.id || null;

    await logGstActivity({
      clientId,
      financialYearId,
      moduleKey: 'compliance_override',
      actionType: approvalStatus === 'PENDING' ? 'override_submitted_for_approval' : 'override_applied',
      severity: 'warning',
      entityType: 'compliance_status_override',
      entityIds: overrideId ? [overrideId] : null,
      details: {
        returnPeriod,
        moduleKey,
        overrideStatus,
        reason,
        approvalStatus,
      },
      createdBy: actorId,
    });

    return res.json({
      success: true,
      message:
        approvalStatus === 'PENDING'
          ? 'Compliance override submitted for approval.'
          : 'Compliance override applied.',
      data: {
        id: overrideId,
        approvalStatus,
      },
    });
  } catch (error) {
    console.error('Create compliance override error:', error);
    return res.status(500).json({ success: false, message: 'Failed to create compliance override.' });
  }
});

// Approve/reject override
router.post('/compliance-overrides/:clientId/:overrideId/decision', async (req, res) => {
  const db = await pool.connect();
  try {
    const { clientId } = req.params;
    const overrideId = toPositiveInt(req.params.overrideId);
    const actorId = toPositiveInt(req.user?.id);
    const decisionRaw = String(req.body?.decision || '').trim().toUpperCase();
    const decision = decisionRaw === 'APPROVE' ? 'APPROVED' : decisionRaw === 'REJECT' ? 'REJECTED' : null;
    const reviewerNotes = typeof req.body?.reviewerNotes === 'string' ? req.body.reviewerNotes.trim().slice(0, 1000) : null;

    if (!overrideId) {
      return res.status(400).json({ success: false, message: 'overrideId is required.' });
    }
    if (!decision) {
      return res.status(400).json({ success: false, message: 'decision must be APPROVE or REJECT.' });
    }

    await db.query('BEGIN');
    const existing = await db.query(
      `SELECT *
       FROM compliance_status_overrides
       WHERE id = $1
         AND client_id = $2
         AND is_active = TRUE
       FOR UPDATE`,
      [overrideId, clientId]
    );
    if (!existing.rows.length) {
      await db.query('ROLLBACK');
      return res.status(404).json({ success: false, message: 'Override request not found.' });
    }
    const row = existing.rows[0];
    if (row.approval_status !== 'PENDING') {
      await db.query('ROLLBACK');
      return res.status(400).json({ success: false, message: `Request is already ${row.approval_status}.` });
    }

    const settings = await getComplianceSettings(clientId);
    const allowSelfApproval = Boolean(settings.complianceOverrideWorkflow?.allowSelfApproval);
    if (!allowSelfApproval && actorId && row.requested_by && actorId === row.requested_by) {
      await db.query('ROLLBACK');
      return res.status(400).json({ success: false, message: 'Self-approval is disabled for compliance overrides.' });
    }

    await db.query(
      `UPDATE compliance_status_overrides
       SET approval_status = $1,
           reviewed_by = $2,
           reviewed_at = CURRENT_TIMESTAMP,
           reviewer_notes = $3,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $4`,
      [decision, actorId, reviewerNotes, overrideId]
    );

    await db.query('COMMIT');

    await logGstActivity({
      clientId,
      financialYearId: row.financial_year_id,
      moduleKey: 'compliance_override',
      actionType: decision === 'APPROVED' ? 'override_approved' : 'override_rejected',
      severity: decision === 'APPROVED' ? 'info' : 'warning',
      entityType: 'compliance_status_override',
      entityIds: [overrideId],
      details: {
        returnPeriod: row.return_period,
        moduleKey: row.module_key,
        overrideStatus: row.override_status,
        reviewerNotes,
      },
      createdBy: actorId,
    });

    return res.json({
      success: true,
      message: decision === 'APPROVED' ? 'Override approved.' : 'Override rejected.',
      data: { id: overrideId, approvalStatus: decision },
    });
  } catch (error) {
    await db.query('ROLLBACK');
    console.error('Compliance override decision error:', error);
    return res.status(500).json({ success: false, message: 'Failed to process override decision.' });
  } finally {
    db.release();
  }
});

// Soft delete override
router.delete('/compliance-overrides/:clientId/:overrideId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const overrideId = toPositiveInt(req.params.overrideId);
    const actorId = toPositiveInt(req.user?.id);
    if (!overrideId) {
      return res.status(400).json({ success: false, message: 'overrideId is required.' });
    }

    const existing = await pool.query(
      `SELECT *
       FROM compliance_status_overrides
       WHERE id = $1
         AND client_id = $2
         AND is_active = TRUE`,
      [overrideId, clientId]
    );
    if (!existing.rows.length) {
      return res.status(404).json({ success: false, message: 'Override not found.' });
    }

    await pool.query(
      `UPDATE compliance_status_overrides
       SET is_active = FALSE,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1`,
      [overrideId]
    );

    const row = existing.rows[0];
    await logGstActivity({
      clientId,
      financialYearId: row.financial_year_id,
      moduleKey: 'compliance_override',
      actionType: 'override_revoked',
      severity: 'warning',
      entityType: 'compliance_status_override',
      entityIds: [overrideId],
      details: {
        returnPeriod: row.return_period,
        moduleKey: row.module_key,
        overrideStatus: row.override_status,
      },
      createdBy: actorId,
    });

    return res.json({ success: true, message: 'Override removed.' });
  } catch (error) {
    console.error('Compliance override delete error:', error);
    return res.status(500).json({ success: false, message: 'Failed to remove override.' });
  }
});

// Data quality diagnostics
router.get('/data-quality/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const financialYearId = toPositiveInt(req.query.financialYearId);
    const returnPeriod = String(req.query.returnPeriod || '').trim();
    const startDate = String(req.query.start_date || '').trim();
    const endDate = String(req.query.end_date || '').trim();

    if (!financialYearId) {
      return res.status(400).json({ success: false, message: 'financialYearId is required.' });
    }

    const params = [clientId, financialYearId];
    let periodFilter = '';
    if (returnPeriod) {
      params.push(returnPeriod);
      periodFilter += ` AND return_period = $${params.length}`;
    }
    if (startDate) {
      params.push(startDate);
      periodFilter += ` AND to_date(return_period, 'MMYYYY') >= $${params.length}::date`;
    }
    if (endDate) {
      params.push(endDate);
      periodFilter += ` AND to_date(return_period, 'MMYYYY') <= $${params.length}::date`;
    }

    const duplicateSql = (tableName, moduleKey, invoiceColumn = 'invoice_number') => `
      SELECT
        '${moduleKey}'::text AS module,
        return_period,
        ${invoiceColumn} AS invoice_number,
        COUNT(*)::int AS duplicate_count
      FROM ${tableName}
      WHERE client_id = $1
        AND financial_year_id = $2
        ${periodFilter}
        AND ${invoiceColumn} IS NOT NULL
        AND BTRIM(${invoiceColumn}) <> ''
      GROUP BY return_period, ${invoiceColumn}
      HAVING COUNT(*) > 1
      ORDER BY duplicate_count DESC
      LIMIT 75
    `;

    const [
      gstr1Dup,
      gstr2bDup,
      booksSalesDup,
      booksPurchDup,
      gstr1Issues,
      gstr2bIssues,
      booksPurchIssues,
    ] = await Promise.all([
      pool.query(duplicateSql('gstr1_data', 'gstr1'), params),
      pool.query(duplicateSql('gstr2b_data', 'gstr2b'), params),
      pool.query(duplicateSql('books_sales', 'books_sales'), params),
      pool.query(duplicateSql('books_purchases', 'books_purchases'), params),
      pool.query(
        `SELECT
           COUNT(*) FILTER (
             WHERE party_gstin IS NULL
               OR LENGTH(BTRIM(COALESCE(party_gstin, ''))) <> 15
               OR NOT (UPPER(BTRIM(party_gstin)) ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][A-Z0-9]Z[A-Z0-9]$')
           )::int AS invalid_gstin,
           COUNT(*) FILTER (
             WHERE invoice_number IS NULL OR BTRIM(invoice_number) = ''
           )::int AS missing_invoice
         FROM gstr1_data
         WHERE client_id = $1
           AND financial_year_id = $2
           ${periodFilter}`,
        params
      ),
      pool.query(
        `SELECT
           COUNT(*) FILTER (
             WHERE supplier_gstin IS NULL
               OR LENGTH(BTRIM(COALESCE(supplier_gstin, ''))) <> 15
               OR NOT (UPPER(BTRIM(supplier_gstin)) ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][A-Z0-9]Z[A-Z0-9]$')
           )::int AS invalid_gstin,
           COUNT(*) FILTER (
             WHERE invoice_number IS NULL OR BTRIM(invoice_number) = ''
           )::int AS missing_invoice
         FROM gstr2b_data
         WHERE client_id = $1
           AND financial_year_id = $2
           ${periodFilter}`,
        params
      ),
      pool.query(
        `SELECT
           COUNT(*) FILTER (
             WHERE supplier_gstin IS NULL
               OR LENGTH(BTRIM(COALESCE(supplier_gstin, ''))) <> 15
               OR NOT (UPPER(BTRIM(supplier_gstin)) ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][A-Z0-9]Z[A-Z0-9]$')
           )::int AS invalid_gstin,
           COUNT(*) FILTER (
             WHERE invoice_number IS NULL OR BTRIM(invoice_number) = ''
           )::int AS missing_invoice
         FROM books_purchases
         WHERE client_id = $1
           AND financial_year_id = $2
           ${periodFilter}`,
        params
      ),
    ]);

    const duplicateRows = [
      ...(gstr1Dup.rows || []),
      ...(gstr2bDup.rows || []),
      ...(booksSalesDup.rows || []),
      ...(booksPurchDup.rows || []),
    ]
      .sort((a, b) => Number(b.duplicate_count || 0) - Number(a.duplicate_count || 0))
      .slice(0, 200);

    const summary = {
      gstr1_invalid_gstin: gstr1Issues.rows[0]?.invalid_gstin || 0,
      gstr1_missing_invoice: gstr1Issues.rows[0]?.missing_invoice || 0,
      gstr2b_invalid_gstin: gstr2bIssues.rows[0]?.invalid_gstin || 0,
      gstr2b_missing_invoice: gstr2bIssues.rows[0]?.missing_invoice || 0,
      books_purchases_invalid_gstin: booksPurchIssues.rows[0]?.invalid_gstin || 0,
      books_purchases_missing_invoice: booksPurchIssues.rows[0]?.missing_invoice || 0,
      duplicate_groups: duplicateRows.length,
    };

    const totalIssueCount =
      Object.values(summary)
        .filter((value) => typeof value === 'number')
        .reduce((acc, value) => acc + value, 0);
    const qualityScore = Math.max(0, 100 - Math.min(100, totalIssueCount * 2));

    return res.json({
      success: true,
      data: {
        summary: {
          ...summary,
          total_issues: totalIssueCount,
          quality_score: qualityScore,
        },
        duplicates: duplicateRows,
      },
    });
  } catch (error) {
    console.error('Data quality report error:', error);
    return res.status(500).json({ success: false, message: 'Failed to load data quality report.' });
  }
});

// Unified audit stream
router.get('/audit-events/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const financialYearId = toPositiveInt(req.query.financialYearId);
    const limit = Math.min(1000, Math.max(25, toPositiveInt(req.query.limit) || 200));

    const params = [clientId];
    let fyFilter = '';
    if (financialYearId) {
      params.push(financialYearId);
      fyFilter = ` AND (a.financial_year_id IS NULL OR a.financial_year_id = $${params.length})`;
    }
    params.push(limit);

    const activityResult = await pool.query(
      `SELECT
         'gst_activity'::text AS source,
         a.id,
         a.client_id,
         a.financial_year_id,
         a.module_key,
         a.action_type,
         a.severity,
         a.entity_type,
         a.entity_ids,
         a.details,
         a.created_by,
         a.created_at,
         COALESCE(u.name, u.email, CONCAT('User #', a.created_by::text)) AS actor_name
       FROM gst_activity_log a
       LEFT JOIN users u ON u.id = a.created_by
       WHERE a.client_id = $1
         ${fyFilter}
       ORDER BY a.created_at DESC, a.id DESC
       LIMIT $${params.length}`,
      params
    );

    return res.json({
      success: true,
      data: {
        rows: activityResult.rows || [],
        total: activityResult.rowCount || 0,
      },
    });
  } catch (error) {
    console.error('Audit events report error:', error);
    return res.status(500).json({ success: false, message: 'Failed to load audit events.' });
  }
});

// ============================================
// OVERALL DASHBOARD (All clients in workspace)
// ============================================
router.get('/dashboard-overall/:workspaceId', async (req, res) => {
  try {
    const { workspaceId } = req.params;

    // Verify access
    const access = await pool.query(
      `SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`,
      [workspaceId, req.user.id]
    );
    if (access.rows.length === 0) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    // Get all clients in workspace
    const clientsResult = await pool.query(
      `SELECT c.id, c.name, c.gstin, c.trade_name, c.state_code FROM clients c WHERE c.workspace_id = $1 ORDER BY c.name`,
      [workspaceId]
    );

    const clientSummaries = [];
    for (const client of clientsResult.rows) {
      // Get latest FY
      const fyResult = await pool.query(
        `SELECT id, name FROM financial_years WHERE client_id = $1 ORDER BY year_start DESC LIMIT 1`,
        [client.id]
      );
      const fyId = fyResult.rows[0]?.id;
      const fyName = fyResult.rows[0]?.name || '-';

      let gstr1Count = 0, gstr2bCount = 0, salesCount = 0, purchasesCount = 0;
      let gstr1Total = 0, gstr2bTotal = 0;
      let gstr3bMonths = 0;

      if (fyId) {
        const g1 = await pool.query(`SELECT COUNT(*)::int as c, COALESCE(SUM(taxable_value),0)::numeric as t FROM gstr1_data WHERE client_id=$1 AND financial_year_id=$2`, [client.id, fyId]);
        gstr1Count = g1.rows[0].c; gstr1Total = parseFloat(g1.rows[0].t);

        const g2 = await pool.query(`SELECT COUNT(*)::int as c, COALESCE(SUM(taxable_value),0)::numeric as t FROM gstr2b_data WHERE client_id=$1 AND financial_year_id=$2`, [client.id, fyId]);
        gstr2bCount = g2.rows[0].c; gstr2bTotal = parseFloat(g2.rows[0].t);

        const bs = await pool.query(`SELECT COUNT(*)::int as c FROM books_sales WHERE client_id=$1 AND financial_year_id=$2`, [client.id, fyId]);
        salesCount = bs.rows[0].c;

        const bp = await pool.query(`SELECT COUNT(*)::int as c FROM books_purchases WHERE client_id=$1 AND financial_year_id=$2`, [client.id, fyId]);
        purchasesCount = bp.rows[0].c;

        const g3 = await pool.query(`SELECT COUNT(*)::int as c FROM gstr3b_data WHERE client_id=$1 AND financial_year_id=$2`, [client.id, fyId]);
        gstr3bMonths = g3.rows[0].c;
      }

      // Filing health score (simple: data completeness)
      const hasData = gstr1Count > 0 || gstr2bCount > 0 || salesCount > 0 || purchasesCount > 0;
      const dataPoints = [gstr1Count > 0, gstr2bCount > 0, salesCount > 0, purchasesCount > 0, gstr3bMonths > 0];
      const healthScore = Math.round((dataPoints.filter(Boolean).length / dataPoints.length) * 100);

      clientSummaries.push({
        id: client.id,
        name: client.name,
        gstin: client.gstin,
        tradeName: client.trade_name,
        stateCode: client.state_code,
        financialYear: fyName,
        gstr1: { count: gstr1Count, total: gstr1Total },
        gstr2b: { count: gstr2bCount, total: gstr2bTotal },
        booksSales: salesCount,
        booksPurchases: purchasesCount,
        gstr3bMonths,
        healthScore,
        hasData,
      });
    }

    const totalClients = clientSummaries.length;
    const activeClients = clientSummaries.filter(c => c.hasData).length;

    res.json({
      success: true,
      data: {
        totalClients,
        activeClients,
        clients: clientSummaries,
      },
    });
  } catch (error) {
    console.error('Overall dashboard error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

module.exports = router;

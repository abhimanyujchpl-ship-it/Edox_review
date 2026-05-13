const express = require('express');
const router = express.Router();
const pool = require('../config/database');
const authMiddleware = require('../middleware/auth');
const { enforceClientAccess } = require('../middleware/clientAccess');
const { getComplianceSettings, normalizeComplianceSettings } = require('../utils/complianceSettings');

// Apply auth middleware to all routes
router.use(authMiddleware);
router.use(enforceClientAccess());

const COMPLIANCE_OVERRIDE_MODULES = new Set(['gstr1', 'gstr2b', 'gstr3b', 'ims', 'books']);
const APPROVAL_STATUSES = new Set(['PENDING', 'APPROVED', 'REJECTED']);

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

    // Run all queries in parallel (6 queries total instead of period-wise loops)
    const [gstr1Result, gstr2bResult, gstr3bResult, booksSalesResult, booksPurchasesResult, imsByPeriodResult] = await Promise.all([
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

      const gstr1Filed = Boolean(gstr1?.filing_date || gstr1?.arn);
      const gstr3bFiled = Boolean(
        gstr3bData &&
        (
          String(gstr3bData.filing_status || '').toLowerCase() === 'filed' ||
          gstr3bData.filing_date ||
          gstr3bData.arn
        )
      );

      const statusRow = {
        month: month.label,
        returnPeriod,
        dueDate: getDueDate(returnPeriod),
        gstr1: {
          status: gstr1Filed ? 'Filed' : 'Pending',
          invoices: gstr1Count,
          arn: gstr1?.arn || null,
          filedDate: gstr1?.filing_date || null,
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
          status: gstr3bFiled ? 'Filed' : 'Pending',
          taxPayable: gstr3bData ? 
            parseFloat(gstr3bData.tax_payable_igst || 0) + 
            parseFloat(gstr3bData.tax_payable_cgst || 0) + 
            parseFloat(gstr3bData.tax_payable_sgst || 0) : 0,
          itcClaimed: gstr3bData ?
            parseFloat(gstr3bData.itc_net_igst || 0) +
            parseFloat(gstr3bData.itc_net_cgst || 0) +
            parseFloat(gstr3bData.itc_net_sgst || 0) : 0,
          arn: gstr3bData?.arn || null,
          filedDate: gstr3bData?.filing_date || null,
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
        `SELECT COUNT(*) as count, COALESCE(SUM(taxable_value), 0) as total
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

// Helper function to get due dates for returns
function getDueDate(returnPeriod) {
  const month = parseInt(returnPeriod.substring(0, 2));
  const year = parseInt(returnPeriod.substring(2));
  
  // Next month calculation
  let nextMonth = month + 1;
  let nextYear = year;
  if (nextMonth > 12) {
    nextMonth = 1;
    nextYear = year + 1;
  }
  
  return {
    gstr1: `${nextYear}-${String(nextMonth).padStart(2, '0')}-11`,
    gstr3b: `${nextYear}-${String(nextMonth).padStart(2, '0')}-20`,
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
    const settings = normalizeComplianceSettings(req.body);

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

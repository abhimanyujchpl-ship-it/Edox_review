const express = require('express');
const router = express.Router();
const pool = require('../config/database');
const authMiddleware = require('../middleware/auth');

// Apply auth middleware to all routes
router.use(authMiddleware);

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
            totalMonths: 0,
          },
        },
      });
    }

    // Run all queries in parallel (5 queries total instead of 60)
    const [gstr1Result, gstr2bResult, gstr3bResult, booksSalesResult, booksPurchasesResult] = await Promise.all([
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
    ]);

    // Index results by return_period for O(1) lookup
    const gstr1Map = new Map(gstr1Result.rows.map(r => [r.return_period, r]));
    const gstr2bMap = new Map(gstr2bResult.rows.map(r => [r.return_period, r]));
    const gstr3bMap = new Map(gstr3bResult.rows.map(r => [r.return_period, r]));
    const booksSalesMap = new Map(booksSalesResult.rows.map(r => [r.return_period, r]));
    const booksPurchasesMap = new Map(booksPurchasesResult.rows.map(r => [r.return_period, r]));

    const complianceStatus = [];

    for (const month of filteredMonths) {
      const returnPeriod = month.period;
      
      const gstr1 = gstr1Map.get(returnPeriod);
      const gstr2b = gstr2bMap.get(returnPeriod);
      const gstr3bData = gstr3bMap.get(returnPeriod);
      const booksSales = booksSalesMap.get(returnPeriod);
      const booksPurchases = booksPurchasesMap.get(returnPeriod);

      const gstr1Count = gstr1 ? parseInt(gstr1.count, 10) : 0;
      const gstr2bCount = gstr2b ? parseInt(gstr2b.count, 10) : 0;
      const salesCount = booksSales ? parseInt(booksSales.count, 10) : 0;
      const purchasesCount = booksPurchases ? parseInt(booksPurchases.count, 10) : 0;

      const gstr1Filed = Boolean(gstr1?.filing_date || gstr1?.arn);
      const gstr3bFiled = Boolean(
        gstr3bData &&
        (
          String(gstr3bData.filing_status || '').toLowerCase() === 'filed' ||
          gstr3bData.filing_date ||
          gstr3bData.arn
        )
      );

      complianceStatus.push({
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
      });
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

    // Run all queries in parallel (7 queries simultaneously instead of sequentially)
    const [gstr1Count, gstr2bCount, booksSalesCount, booksPurchasesCount, gstr3bCount, matchedSales, matchedPurchases] = await Promise.all([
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
    ]);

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
    const result = await pool.query(
      `SELECT settings FROM compliance_settings WHERE client_id = $1`,
      [clientId]
    );
    if (result.rows.length === 0) {
      return res.json({ success: true, data: null });
    }
    res.json({ success: true, data: result.rows[0].settings });
  } catch (error) {
    console.error('Get compliance settings error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Save compliance settings for a client
router.put('/compliance-settings/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const settings = req.body;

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

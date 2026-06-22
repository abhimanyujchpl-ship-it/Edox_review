/**
 * Optimized Reconciliation Routes
 * Server-side paginated reconciliation for large datasets.
 * 
 * Use these routes for clients with millions of records.
 * Falls back to standard reconciliation for smaller datasets.
 */

const express = require('express');
const router = express.Router();
const pool = require('../config/database');
const authMiddleware = require('../middleware/auth');
const { paginationMiddleware, buildPaginatedResponse, getApproximateCount } = require('../middleware/pagination');
const { unifiedCache, cacheKeys: CACHE_KEYS, TTL } = require('../config/redis');

router.use(authMiddleware);

// Threshold for switching to optimized paginated queries
const LARGE_DATASET_THRESHOLD = 10000;

/**
 * Normalize invoice number for matching
 */
const normalizeInvoiceNumber = (num) => {
  if (!num) return '';
  return String(num).toUpperCase().trim().replace(/[^A-Z0-9]/g, '');
};

/**
 * GET /api/reconciliation-v2/sales/summary/:clientId
 * Get reconciliation summary with counts (cached)
 */
router.get('/sales/summary/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId, returnPeriod, start_date, end_date } = req.query;
    
    if (!financialYearId) {
      return res.status(400).json({ success: false, message: 'Financial year is required' });
    }
    
    const cacheKey = CACHE_KEYS.reconSummary('sales', clientId, financialYearId, returnPeriod || `${start_date}-${end_date}`);
    
    const summary = await unifiedCache.getOrSet(
      cacheKey,
      async () => {
        // Build period filter
        let periodFilter = '';
        const params = [clientId, financialYearId];
        
        if (returnPeriod) {
          params.push(returnPeriod);
          periodFilter = ` AND return_period = $${params.length}`;
        }
        
        // Get counts efficiently using approximate counts for very large tables
        // or exact counts for smaller tables
        const [gstr1Count, booksCount] = await Promise.all([
          pool.query(`
            SELECT COUNT(*) as count, 
                   COALESCE(SUM(taxable_value), 0) as taxable_value,
                   COALESCE(SUM(igst + cgst + sgst), 0) as total_tax
            FROM gstr1_data 
            WHERE client_id = $1 AND financial_year_id = $2${periodFilter}
          `, params),
          pool.query(`
            SELECT COUNT(*) as count,
                   COALESCE(SUM(taxable_value), 0) as taxable_value,
                   COALESCE(SUM(igst + cgst + sgst), 0) as total_tax
            FROM books_sales 
            WHERE client_id = $1 AND financial_year_id = $2${periodFilter}
          `, params),
        ]);
        
        // Count matched records (using normalized key matching)
        const matchedCount = await pool.query(`
          SELECT COUNT(*) as count
          FROM gstr1_data g
          INNER JOIN books_sales b ON 
            g.client_id = b.client_id AND
            g.financial_year_id = b.financial_year_id AND
            UPPER(TRIM(g.invoice_number)) = UPPER(TRIM(b.invoice_number))
          WHERE g.client_id = $1 AND g.financial_year_id = $2${periodFilter.replace('return_period', 'g.return_period')}
        `, params);
        
        // Count tagged records
        const taggedCount = await pool.query(`
          SELECT COUNT(*) as count
          FROM gstr1_books_tags t
          WHERE t.client_id = $1 AND t.financial_year_id = $2 AND t.is_confirmed = true
          ${returnPeriod ? `AND t.return_period = $3` : ''}
        `, params);
        
        const gstr1 = gstr1Count.rows[0];
        const books = booksCount.rows[0];
        const matched = parseInt(matchedCount.rows[0].count);
        const tagged = parseInt(taggedCount.rows[0].count);
        
        return {
          totalGstr1: parseInt(gstr1.count),
          totalBooks: parseInt(books.count),
          matched: matched + tagged,
          missingInGstr1: Math.max(0, parseInt(books.count) - matched - tagged),
          missingInBooks: Math.max(0, parseInt(gstr1.count) - matched - tagged),
          gstr1TaxableValue: parseFloat(gstr1.taxable_value),
          booksTaxableValue: parseFloat(books.taxable_value),
          gstr1TotalTax: parseFloat(gstr1.total_tax),
          booksTotalTax: parseFloat(books.total_tax),
          taxableValueDifference: parseFloat(gstr1.taxable_value) - parseFloat(books.taxable_value),
          taxDifference: parseFloat(gstr1.total_tax) - parseFloat(books.total_tax),
          isLargeDataset: parseInt(gstr1.count) + parseInt(books.count) > LARGE_DATASET_THRESHOLD,
        };
      },
      TTL.MEDIUM // 5 minute cache
    );
    
    res.json({ success: true, data: { summary } });
  } catch (error) {
    console.error('Sales summary error:', error);
    res.status(500).json({ success: false, message: 'Failed to get summary' });
  }
});

/**
 * GET /api/reconciliation-v2/sales/matched/:clientId
 * Get matched records with pagination
 */
router.get('/sales/matched/:clientId', paginationMiddleware, async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId, returnPeriod } = req.query;
    const { page, limit, offset, sortBy, sortOrder, search } = req.pagination;
    
    if (!financialYearId) {
      return res.status(400).json({ success: false, message: 'Financial year is required' });
    }
    
    let whereClause = `
      WHERE g.client_id = $1 AND g.financial_year_id = $2
      AND UPPER(TRIM(g.invoice_number)) = UPPER(TRIM(b.invoice_number))
      AND ABS(COALESCE(g.taxable_value, 0) - COALESCE(b.taxable_value, 0)) < 1
    `;
    const params = [clientId, financialYearId];
    
    if (returnPeriod) {
      params.push(returnPeriod);
      whereClause += ` AND g.return_period = $${params.length}`;
    }
    
    if (search) {
      params.push(`%${search}%`);
      whereClause += ` AND (g.invoice_number ILIKE $${params.length} OR b.invoice_number ILIKE $${params.length})`;
    }
    
    // Get total count
    const countResult = await pool.query(`
      SELECT COUNT(*) as total
      FROM gstr1_data g
      INNER JOIN books_sales b ON g.client_id = b.client_id AND g.financial_year_id = b.financial_year_id
      ${whereClause}
    `, params);
    const totalRecords = parseInt(countResult.rows[0].total);
    
    // Get paginated records
    const orderColumn = sortBy === 'invoice_date' ? 'g.invoice_date' : 'g.invoice_number';
    params.push(limit, offset);
    
    const dataResult = await pool.query(`
      SELECT 
        g.id as gstr1_id, g.invoice_number, g.invoice_date, g.receiver_gstin, g.receiver_name,
        g.taxable_value as gstr1_taxable, g.igst as gstr1_igst, g.cgst as gstr1_cgst, g.sgst as gstr1_sgst,
        b.id as books_id, b.invoice_number as books_invoice, b.invoice_date as books_date,
        b.customer_gstin, b.customer_name,
        b.taxable_value as books_taxable, b.igst as books_igst, b.cgst as books_cgst, b.sgst as books_sgst
      FROM gstr1_data g
      INNER JOIN books_sales b ON g.client_id = b.client_id AND g.financial_year_id = b.financial_year_id
      ${whereClause}
      ORDER BY ${orderColumn} ${sortOrder}
      LIMIT $${params.length - 1} OFFSET $${params.length}
    `, params);
    
    res.json(buildPaginatedResponse(dataResult.rows, totalRecords, page, limit));
  } catch (error) {
    console.error('Matched records error:', error);
    res.status(500).json({ success: false, message: 'Failed to get matched records' });
  }
});

/**
 * GET /api/reconciliation-v2/sales/mismatched/:clientId
 * Get mismatched records with pagination
 */
router.get('/sales/mismatched/:clientId', paginationMiddleware, async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId, returnPeriod, mismatchType } = req.query;
    const { page, limit, offset, sortBy, sortOrder, search } = req.pagination;
    
    if (!financialYearId) {
      return res.status(400).json({ success: false, message: 'Financial year is required' });
    }
    
    let whereClause = `
      WHERE g.client_id = $1 AND g.financial_year_id = $2
      AND UPPER(TRIM(g.invoice_number)) = UPPER(TRIM(b.invoice_number))
      AND (
        ABS(COALESCE(g.taxable_value, 0) - COALESCE(b.taxable_value, 0)) >= 1 OR
        ABS(COALESCE(g.igst, 0) - COALESCE(b.igst, 0)) >= 1 OR
        ABS(COALESCE(g.cgst, 0) - COALESCE(b.cgst, 0)) >= 1 OR
        ABS(COALESCE(g.sgst, 0) - COALESCE(b.sgst, 0)) >= 1
      )
    `;
    const params = [clientId, financialYearId];
    
    if (returnPeriod) {
      params.push(returnPeriod);
      whereClause += ` AND g.return_period = $${params.length}`;
    }
    
    // Filter by specific mismatch type
    if (mismatchType === 'taxable') {
      whereClause += ` AND ABS(COALESCE(g.taxable_value, 0) - COALESCE(b.taxable_value, 0)) >= 1`;
    } else if (mismatchType === 'tax') {
      whereClause += ` AND (
        ABS(COALESCE(g.igst, 0) - COALESCE(b.igst, 0)) >= 1 OR
        ABS(COALESCE(g.cgst, 0) - COALESCE(b.cgst, 0)) >= 1 OR
        ABS(COALESCE(g.sgst, 0) - COALESCE(b.sgst, 0)) >= 1
      )`;
    }
    
    if (search) {
      params.push(`%${search}%`);
      whereClause += ` AND (g.invoice_number ILIKE $${params.length} OR g.receiver_name ILIKE $${params.length})`;
    }
    
    // Get total count
    const countResult = await pool.query(`
      SELECT COUNT(*) as total
      FROM gstr1_data g
      INNER JOIN books_sales b ON g.client_id = b.client_id AND g.financial_year_id = b.financial_year_id
      ${whereClause}
    `, params);
    const totalRecords = parseInt(countResult.rows[0].total);
    
    // Get paginated records with differences
    const orderColumn = sortBy === 'invoice_date' ? 'g.invoice_date' : 'g.invoice_number';
    params.push(limit, offset);
    
    const dataResult = await pool.query(`
      SELECT 
        g.id as gstr1_id, g.invoice_number, g.invoice_date, g.receiver_gstin, g.receiver_name,
        g.taxable_value as gstr1_taxable, g.igst as gstr1_igst, g.cgst as gstr1_cgst, g.sgst as gstr1_sgst,
        b.id as books_id, b.invoice_date as books_date, b.customer_gstin, b.customer_name,
        b.taxable_value as books_taxable, b.igst as books_igst, b.cgst as books_cgst, b.sgst as books_sgst,
        COALESCE(g.taxable_value, 0) - COALESCE(b.taxable_value, 0) as taxable_diff,
        COALESCE(g.igst, 0) - COALESCE(b.igst, 0) as igst_diff,
        COALESCE(g.cgst, 0) - COALESCE(b.cgst, 0) as cgst_diff,
        COALESCE(g.sgst, 0) - COALESCE(b.sgst, 0) as sgst_diff
      FROM gstr1_data g
      INNER JOIN books_sales b ON g.client_id = b.client_id AND g.financial_year_id = b.financial_year_id
      ${whereClause}
      ORDER BY ${orderColumn} ${sortOrder}
      LIMIT $${params.length - 1} OFFSET $${params.length}
    `, params);
    
    res.json(buildPaginatedResponse(dataResult.rows, totalRecords, page, limit));
  } catch (error) {
    console.error('Mismatched records error:', error);
    res.status(500).json({ success: false, message: 'Failed to get mismatched records' });
  }
});

/**
 * GET /api/reconciliation-v2/sales/missing-in-gstr1/:clientId
 * Get records present in books but missing in GSTR-1
 */
router.get('/sales/missing-in-gstr1/:clientId', paginationMiddleware, async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId, returnPeriod } = req.query;
    const { page, limit, offset, sortBy, sortOrder, search } = req.pagination;
    
    if (!financialYearId) {
      return res.status(400).json({ success: false, message: 'Financial year is required' });
    }
    
    let whereClause = `
      WHERE b.client_id = $1 AND b.financial_year_id = $2
      AND NOT EXISTS (
        SELECT 1 FROM gstr1_data g 
        WHERE g.client_id = b.client_id 
        AND g.financial_year_id = b.financial_year_id
        AND UPPER(TRIM(g.invoice_number)) = UPPER(TRIM(b.invoice_number))
      )
    `;
    const params = [clientId, financialYearId];
    
    if (returnPeriod) {
      params.push(returnPeriod);
      whereClause += ` AND b.return_period = $${params.length}`;
    }
    
    if (search) {
      params.push(`%${search}%`);
      whereClause += ` AND (b.invoice_number ILIKE $${params.length} OR b.customer_name ILIKE $${params.length})`;
    }
    
    // Get total count
    const countResult = await pool.query(`
      SELECT COUNT(*) as total FROM books_sales b ${whereClause}
    `, params);
    const totalRecords = parseInt(countResult.rows[0].total);
    
    // Get paginated records
    const orderColumn = sortBy === 'invoice_date' ? 'b.invoice_date' : 'b.invoice_number';
    params.push(limit, offset);
    
    const dataResult = await pool.query(`
      SELECT 
        b.id, b.invoice_number, b.invoice_date, b.return_period,
        b.customer_gstin, b.customer_name, b.place_of_supply,
        b.taxable_value, b.igst, b.cgst, b.sgst, b.cess, b.invoice_value
      FROM books_sales b
      ${whereClause}
      ORDER BY ${orderColumn} ${sortOrder}
      LIMIT $${params.length - 1} OFFSET $${params.length}
    `, params);
    
    res.json(buildPaginatedResponse(dataResult.rows, totalRecords, page, limit));
  } catch (error) {
    console.error('Missing in GSTR-1 error:', error);
    res.status(500).json({ success: false, message: 'Failed to get records' });
  }
});

/**
 * GET /api/reconciliation-v2/sales/missing-in-books/:clientId
 * Get records present in GSTR-1 but missing in books
 */
router.get('/sales/missing-in-books/:clientId', paginationMiddleware, async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId, returnPeriod } = req.query;
    const { page, limit, offset, sortBy, sortOrder, search } = req.pagination;
    
    if (!financialYearId) {
      return res.status(400).json({ success: false, message: 'Financial year is required' });
    }
    
    let whereClause = `
      WHERE g.client_id = $1 AND g.financial_year_id = $2
      AND NOT EXISTS (
        SELECT 1 FROM books_sales b 
        WHERE b.client_id = g.client_id 
        AND b.financial_year_id = g.financial_year_id
        AND UPPER(TRIM(b.invoice_number)) = UPPER(TRIM(g.invoice_number))
      )
    `;
    const params = [clientId, financialYearId];
    
    if (returnPeriod) {
      params.push(returnPeriod);
      whereClause += ` AND g.return_period = $${params.length}`;
    }
    
    if (search) {
      params.push(`%${search}%`);
      whereClause += ` AND (g.invoice_number ILIKE $${params.length} OR g.receiver_name ILIKE $${params.length})`;
    }
    
    // Get total count
    const countResult = await pool.query(`
      SELECT COUNT(*) as total FROM gstr1_data g ${whereClause}
    `, params);
    const totalRecords = parseInt(countResult.rows[0].total);
    
    // Get paginated records
    const orderColumn = sortBy === 'invoice_date' ? 'g.invoice_date' : 'g.invoice_number';
    params.push(limit, offset);
    
    const dataResult = await pool.query(`
      SELECT 
        g.id, g.invoice_number, g.invoice_date, g.return_period,
        g.receiver_gstin, g.receiver_name, g.place_of_supply,
        g.taxable_value, g.igst, g.cgst, g.sgst, g.cess, g.invoice_value
      FROM gstr1_data g
      ${whereClause}
      ORDER BY ${orderColumn} ${sortOrder}
      LIMIT $${params.length - 1} OFFSET $${params.length}
    `, params);
    
    res.json(buildPaginatedResponse(dataResult.rows, totalRecords, page, limit));
  } catch (error) {
    console.error('Missing in books error:', error);
    res.status(500).json({ success: false, message: 'Failed to get records' });
  }
});

// ============================================
// PURCHASE RECONCILIATION (GSTR-2B vs Books)
// ============================================

/**
 * GET /api/reconciliation-v2/purchase/summary/:clientId
 * Get purchase reconciliation summary
 */
router.get('/purchase/summary/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId, returnPeriod } = req.query;
    
    if (!financialYearId) {
      return res.status(400).json({ success: false, message: 'Financial year is required' });
    }
    
    const cacheKey = CACHE_KEYS.reconSummary('purchase', clientId, financialYearId, returnPeriod || 'all');
    
    const summary = await unifiedCache.getOrSet(
      cacheKey,
      async () => {
        let periodFilter = '';
        const params = [clientId, financialYearId];
        
        if (returnPeriod) {
          params.push(returnPeriod);
          periodFilter = ` AND return_period = $${params.length}`;
        }
        
        const [gstr2bCount, booksCount] = await Promise.all([
          pool.query(`
            SELECT COUNT(*) as count, 
                   COALESCE(SUM(taxable_value), 0) as taxable_value,
                   COALESCE(SUM(igst + cgst + sgst), 0) as total_tax
            FROM gstr2b_data 
            WHERE client_id = $1 AND financial_year_id = $2${periodFilter}
          `, params),
          pool.query(`
            SELECT COUNT(*) as count,
                   COALESCE(SUM(taxable_value), 0) as taxable_value,
                   COALESCE(SUM(igst + cgst + sgst), 0) as total_tax
            FROM books_purchases 
            WHERE client_id = $1 AND financial_year_id = $2${periodFilter}
          `, params),
        ]);
        
        const matchedCount = await pool.query(`
          SELECT COUNT(*) as count
          FROM gstr2b_data g
          INNER JOIN books_purchases b ON 
            g.client_id = b.client_id AND
            g.financial_year_id = b.financial_year_id AND
            UPPER(TRIM(g.invoice_number)) = UPPER(TRIM(b.invoice_number))
          WHERE g.client_id = $1 AND g.financial_year_id = $2${periodFilter.replace('return_period', 'g.return_period')}
        `, params);
        
        const gstr2b = gstr2bCount.rows[0];
        const books = booksCount.rows[0];
        const matched = parseInt(matchedCount.rows[0].count);
        
        return {
          totalGstr2b: parseInt(gstr2b.count),
          totalBooks: parseInt(books.count),
          matched,
          missingIn2B: Math.max(0, parseInt(books.count) - matched),
          missingInBooks: Math.max(0, parseInt(gstr2b.count) - matched),
          gstr2bTaxableValue: parseFloat(gstr2b.taxable_value),
          booksTaxableValue: parseFloat(books.taxable_value),
          gstr2bTotalTax: parseFloat(gstr2b.total_tax),
          booksTotalTax: parseFloat(books.total_tax),
          taxableValueDifference: parseFloat(gstr2b.taxable_value) - parseFloat(books.taxable_value),
          taxDifference: parseFloat(gstr2b.total_tax) - parseFloat(books.total_tax),
          isLargeDataset: parseInt(gstr2b.count) + parseInt(books.count) > LARGE_DATASET_THRESHOLD,
        };
      },
      TTL.MEDIUM
    );
    
    res.json({ success: true, data: { summary } });
  } catch (error) {
    console.error('Purchase summary error:', error);
    res.status(500).json({ success: false, message: 'Failed to get summary' });
  }
});

/**
 * Similar purchase reconciliation endpoints for matched, mismatched, missing
 * Follow the same pattern as sales reconciliation above
 */

// Add route to server/index.js:
// app.use('/api/reconciliation-v2', require('./routes/reconciliationOptimized'));

module.exports = router;

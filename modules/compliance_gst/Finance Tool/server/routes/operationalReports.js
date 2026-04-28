const express = require('express');
const router = express.Router();
const pool = require('../config/database');
const authMiddleware = require('../middleware/auth');

router.use(authMiddleware);

async function verifyAccess(clientId, userId) {
  const r = await pool.query(
    `SELECT c.id FROM clients c
     JOIN workspace_members wm ON c.workspace_id = wm.workspace_id
     WHERE c.id = $1 AND wm.user_id = $2`,
    [clientId, userId]
  );
  return r.rows.length > 0;
}

const pf = (v) => parseFloat(v || 0);
const pi = (v) => parseInt(v || 0, 10);

// ============================================================
// OPERATIONAL ACTION LISTS
// ============================================================

// 1) Vendor Follow-up List (2B missing)
router.get('/vendor-followup/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    const result = await pool.query(
      `SELECT b.supplier_gstin, b.supplier_name,
              COUNT(*) as inv_count,
              array_agg(b.invoice_number ORDER BY b.book_voucher_date) as invoices,
              array_agg(b.book_voucher_date ORDER BY b.book_voucher_date) as inv_dates,
              SUM(b.taxable_value) as total_taxable,
              SUM(b.igst+b.cgst+b.sgst+b.cess) as missing_itc,
              MIN(CURRENT_DATE - b.book_voucher_date::date) as min_days,
              MAX(CURRENT_DATE - b.book_voucher_date::date) as max_days,
              CASE 
                WHEN MAX(CURRENT_DATE - b.book_voucher_date::date) > 90 THEN 'High'
                WHEN MAX(CURRENT_DATE - b.book_voucher_date::date) > 60 THEN 'Medium'
                ELSE 'Low'
              END as priority
       FROM books_purchases b
       WHERE b.client_id = $1 AND b.financial_year_id = $2
       AND b.itc_eligible = true
       AND NOT EXISTS (
         SELECT 1 FROM gstr2b_data g
         WHERE g.client_id = b.client_id AND g.financial_year_id = b.financial_year_id
         AND UPPER(TRIM(g.invoice_number)) = UPPER(TRIM(b.invoice_number))
         AND UPPER(TRIM(g.supplier_gstin)) = UPPER(TRIM(b.supplier_gstin))
       )
       GROUP BY b.supplier_gstin, b.supplier_name
       ORDER BY SUM(b.igst+b.cgst+b.sgst+b.cess) DESC`,
      [clientId, financialYearId]
    );

    res.json({
      success: true,
      data: {
        rows: result.rows.map(r => ({
          supplierGstin: r.supplier_gstin,
          supplierName: r.supplier_name,
          invCount: pi(r.inv_count),
          invoices: r.invoices,
          invDates: r.inv_dates,
          totalTaxable: pf(r.total_taxable),
          missingItc: pf(r.missing_itc),
          minDays: pi(r.min_days),
          maxDays: pi(r.max_days),
          priority: r.priority,
        })),
        summary: {
          vendorCount: result.rows.length,
          totalMissingItc: result.rows.reduce((s, r) => s + pf(r.missing_itc), 0),
          highPriority: result.rows.filter(r => r.priority === 'High').length,
        }
      }
    });
  } catch (e) {
    console.error('Vendor followup error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// 2) Customer Follow-up List (GSTR-1 missing)
router.get('/customer-followup/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    const result = await pool.query(
      `SELECT b.customer_gstin, b.customer_name,
              COUNT(*) as inv_count,
              array_agg(b.invoice_number ORDER BY b.book_date) as invoices,
              array_agg(b.book_date ORDER BY b.book_date) as inv_dates,
              SUM(b.taxable_value) as total_taxable,
              SUM(b.igst+b.cgst+b.sgst+b.cess) as total_tax,
              MIN(CURRENT_DATE - b.book_date::date) as min_days,
              MAX(CURRENT_DATE - b.book_date::date) as max_days,
              CASE 
                WHEN MAX(CURRENT_DATE - b.book_date::date) > 90 THEN 'High'
                WHEN MAX(CURRENT_DATE - b.book_date::date) > 60 THEN 'Medium'
                ELSE 'Low'
              END as priority
       FROM books_sales b
       WHERE b.client_id = $1 AND b.financial_year_id = $2
       AND NOT EXISTS (
         SELECT 1 FROM gstr1_data g
         WHERE g.client_id = b.client_id AND g.financial_year_id = b.financial_year_id
         AND UPPER(TRIM(g.invoice_number)) = UPPER(TRIM(b.invoice_number))
       )
       GROUP BY b.customer_gstin, b.customer_name
       ORDER BY SUM(b.igst+b.cgst+b.sgst+b.cess) DESC`,
      [clientId, financialYearId]
    );

    res.json({
      success: true,
      data: {
        rows: result.rows.map(r => ({
          customerGstin: r.customer_gstin,
          customerName: r.customer_name,
          invCount: pi(r.inv_count),
          invoices: r.invoices,
          invDates: r.inv_dates,
          totalTaxable: pf(r.total_taxable),
          totalTax: pf(r.total_tax),
          minDays: pi(r.min_days),
          maxDays: pi(r.max_days),
          priority: r.priority,
        })),
        summary: {
          customerCount: result.rows.length,
          totalMissingTax: result.rows.reduce((s, r) => s + pf(r.total_tax), 0),
          highPriority: result.rows.filter(r => r.priority === 'High').length,
        }
      }
    });
  } catch (e) {
    console.error('Customer followup error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// 3) Invoice Error List
router.get('/invoice-errors/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    // Find issues in books_sales
    const salesErrors = await pool.query(
      `SELECT 'Sales' as source, invoice_number, book_date as invoice_date, customer_gstin, customer_name,
              taxable_value, igst, cgst, sgst,
              CASE 
                WHEN invoice_number IS NULL OR TRIM(invoice_number) = '' THEN 'Missing Invoice Number'
                WHEN book_date IS NULL THEN 'Missing Book Date'
                WHEN customer_gstin IS NOT NULL AND LENGTH(customer_gstin) != 15 THEN 'Invalid GSTIN Format'
                WHEN taxable_value < 0 AND LOWER(invoice_number) NOT LIKE '%cn%' THEN 'Negative Value'
                WHEN customer_gstin IS NOT NULL AND NOT (customer_gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[A-Z0-9]{1}Z[A-Z0-9]{1}$') THEN 'Invalid GSTIN Pattern'
                ELSE 'Other'
              END as error_type
       FROM books_sales
       WHERE client_id = $1 AND financial_year_id = $2
       AND (
         invoice_number IS NULL OR TRIM(invoice_number) = ''
         OR book_date IS NULL
         OR (customer_gstin IS NOT NULL AND LENGTH(customer_gstin) != 15)
         OR (taxable_value < 0 AND LOWER(invoice_number) NOT LIKE '%cn%')
         OR (customer_gstin IS NOT NULL AND customer_gstin != '' AND NOT (customer_gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[A-Z0-9]{1}Z[A-Z0-9]{1}$'))
       )`,
      [clientId, financialYearId]
    );

    // Find duplicates in sales
    const salesDuplicates = await pool.query(
      `SELECT 'Sales Duplicate' as source, invoice_number, COUNT(*) as dup_count,
              array_agg(book_date) as dates
       FROM books_sales
       WHERE client_id = $1 AND financial_year_id = $2
       AND invoice_number IS NOT NULL AND TRIM(invoice_number) != ''
       GROUP BY invoice_number
       HAVING COUNT(*) > 1`,
      [clientId, financialYearId]
    );

    // Purchase errors
    const purchaseErrors = await pool.query(
      `SELECT 'Purchases' as source, invoice_number, book_voucher_date as invoice_date, supplier_gstin, supplier_name,
              taxable_value, igst, cgst, sgst,
              CASE 
                WHEN invoice_number IS NULL OR TRIM(invoice_number) = '' THEN 'Missing Invoice Number'
                WHEN book_voucher_date IS NULL THEN 'Missing Book Date'
                WHEN supplier_gstin IS NULL OR LENGTH(supplier_gstin) != 15 THEN 'Invalid GSTIN Format'
                WHEN NOT (supplier_gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[A-Z0-9]{1}Z[A-Z0-9]{1}$') THEN 'Invalid GSTIN Pattern'
                ELSE 'Other'
              END as error_type
       FROM books_purchases
       WHERE client_id = $1 AND financial_year_id = $2
       AND (
         invoice_number IS NULL OR TRIM(invoice_number) = ''
         OR book_voucher_date IS NULL
         OR supplier_gstin IS NULL OR LENGTH(supplier_gstin) != 15
         OR NOT (supplier_gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[A-Z0-9]{1}Z[A-Z0-9]{1}$')
       )`,
      [clientId, financialYearId]
    );

    res.json({
      success: true,
      data: {
        salesErrors: salesErrors.rows,
        salesDuplicates: salesDuplicates.rows,
        purchaseErrors: purchaseErrors.rows,
        summary: {
          totalSalesErrors: salesErrors.rows.length,
          totalSalesDuplicates: salesDuplicates.rows.length,
          totalPurchaseErrors: purchaseErrors.rows.length,
        }
      }
    });
  } catch (e) {
    console.error('Invoice errors error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// 4) Upload Audit Trail
router.get('/audit-trail/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    const result = await pool.query(
      `SELECT u.id, u.file_name, u.file_type, u.upload_type, u.status, u.error_message,
              u.records_processed, u.records_success, u.records_failed,
              u.created_at, us.name as uploaded_by
       FROM uploads u
       LEFT JOIN users us ON u.user_id = us.id
       WHERE u.client_id = $1 
       AND ($2::int IS NULL OR u.financial_year_id = $2)
       ORDER BY u.created_at DESC`,
      [clientId, financialYearId || null]
    );

    res.json({ success: true, data: { rows: result.rows } });
  } catch (e) {
    console.error('Audit trail error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// ============================================================
// MANAGEMENT DASHBOARD
// ============================================================

// GST Recon Health Score & Summary
router.get('/dashboard/health-score/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    // Outward stats
    const booksSales = await pool.query(
      `SELECT COUNT(*) as cnt, SUM(taxable_value) as taxable, SUM(igst+cgst+sgst+cess) as tax
       FROM books_sales WHERE client_id=$1 AND financial_year_id=$2`,
      [clientId, financialYearId]
    );
    const gstr1 = await pool.query(
      `SELECT COUNT(*) as cnt, SUM(taxable_value) as taxable, SUM(igst+cgst+sgst+cess) as tax
       FROM gstr1_data WHERE client_id=$1 AND financial_year_id=$2`,
      [clientId, financialYearId]
    );

    const matchedOutward = await pool.query(
      `SELECT COUNT(*) as cnt, SUM(b.taxable_value) as taxable
       FROM books_sales b
       WHERE b.client_id=$1 AND b.financial_year_id=$2
       AND EXISTS (
         SELECT 1 FROM gstr1_data g 
         WHERE g.client_id = b.client_id AND g.financial_year_id = b.financial_year_id
         AND UPPER(TRIM(g.invoice_number)) = UPPER(TRIM(b.invoice_number))
       )`,
      [clientId, financialYearId]
    );

    // Inward stats
    const booksPurchases = await pool.query(
      `SELECT COUNT(*) as cnt, SUM(taxable_value) as taxable, SUM(igst+cgst+sgst+cess) as itc
       FROM books_purchases WHERE client_id=$1 AND financial_year_id=$2 AND itc_eligible=true`,
      [clientId, financialYearId]
    );
    const gstr2b = await pool.query(
      `SELECT COUNT(*) as cnt, SUM(taxable_value) as taxable, SUM(igst+cgst+sgst+cess) as itc
       FROM gstr2b_data WHERE client_id=$1 AND financial_year_id=$2`,
      [clientId, financialYearId]
    );

    const missingIn2b = await pool.query(
      `SELECT SUM(b.igst+b.cgst+b.sgst+b.cess) as itc
       FROM books_purchases b
       WHERE b.client_id=$1 AND b.financial_year_id=$2 AND b.itc_eligible=true
       AND NOT EXISTS (
         SELECT 1 FROM gstr2b_data g 
         WHERE g.client_id = b.client_id AND g.financial_year_id = b.financial_year_id
         AND UPPER(TRIM(g.invoice_number)) = UPPER(TRIM(b.invoice_number))
         AND UPPER(TRIM(g.supplier_gstin)) = UPPER(TRIM(b.supplier_gstin))
       )`,
      [clientId, financialYearId]
    );

    const booksTotal = pi(booksSales.rows[0]?.cnt);
    const matchedTotal = pi(matchedOutward.rows[0]?.cnt);
    const outwardMatchPct = booksTotal > 0 ? Math.round((matchedTotal / booksTotal) * 100) : 0;

    const purchaseTotal = pf(booksPurchases.rows[0]?.itc);
    const missingItcVal = pf(missingIn2b.rows[0]?.itc);
    const itcMatchPct = purchaseTotal > 0 ? Math.round(((purchaseTotal - missingItcVal) / purchaseTotal) * 100) : 0;

    const overallScore = Math.round((outwardMatchPct + itcMatchPct) / 2);

    res.json({
      success: true,
      data: {
        healthScore: overallScore,
        outward: {
          booksCount: booksTotal,
          gstr1Count: pi(gstr1.rows[0]?.cnt),
          matchedCount: matchedTotal,
          matchPct: outwardMatchPct,
          booksTax: pf(booksSales.rows[0]?.tax),
          gstr1Tax: pf(gstr1.rows[0]?.tax),
        },
        inward: {
          booksCount: pi(booksPurchases.rows[0]?.cnt),
          gstr2bCount: pi(gstr2b.rows[0]?.cnt),
          booksItc: purchaseTotal,
          gstr2bItc: pf(gstr2b.rows[0]?.itc),
          missingItc: missingItcVal,
          matchPct: itcMatchPct,
        },
        exposure: {
          potentialItcLoss: missingItcVal,
          outwardUnderReporting: Math.abs(pf(booksSales.rows[0]?.tax) - pf(gstr1.rows[0]?.tax)),
        }
      }
    });
  } catch (e) {
    console.error('Health score error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Month-wise trend
router.get('/dashboard/monthly-trend/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    // Get books sales by period
    const booksSales = await pool.query(
      `SELECT to_char(book_date, 'YYYY-MM') as period,
              SUM(igst+cgst+sgst+cess) as books_tax
       FROM books_sales WHERE client_id=$1 AND financial_year_id=$2
       GROUP BY to_char(book_date, 'YYYY-MM')
       ORDER BY period`,
      [clientId, financialYearId]
    );

    // Get GSTR-1 by period
    const gstr1Data = await pool.query(
      `SELECT return_period as period, SUM(igst+cgst+sgst+cess) as gstr1_tax
       FROM gstr1_data WHERE client_id=$1 AND financial_year_id=$2
       GROUP BY return_period ORDER BY return_period`,
      [clientId, financialYearId]
    );

    // Get books purchases by period
    const booksPurchases = await pool.query(
      `SELECT to_char(book_voucher_date, 'YYYY-MM') as period,
              SUM(igst+cgst+sgst+cess) as books_itc
       FROM books_purchases WHERE client_id=$1 AND financial_year_id=$2 AND itc_eligible=true
       GROUP BY to_char(book_voucher_date, 'YYYY-MM')
       ORDER BY period`,
      [clientId, financialYearId]
    );

    // Get GSTR-2B by period
    const g2b = await pool.query(
      `SELECT return_period as period, SUM(igst+cgst+sgst+cess) as g2b_itc
       FROM gstr2b_data WHERE client_id=$1 AND financial_year_id=$2
       GROUP BY return_period ORDER BY return_period`,
      [clientId, financialYearId]
    );

    // Combine all periods
    const periods = new Set([
      ...booksSales.rows.map(r => r.period),
      ...gstr1Data.rows.map(r => r.period),
      ...booksPurchases.rows.map(r => r.period),
      ...g2b.rows.map(r => r.period)
    ]);

    const rows = Array.from(periods).sort().map(p => {
      const bs = booksSales.rows.find(r => r.period === p) || {};
      const g1 = gstr1Data.rows.find(r => r.period === p) || {};
      const bp = booksPurchases.rows.find(r => r.period === p) || {};
      const g2 = g2b.rows.find(r => r.period === p) || {};
      return {
        period: p,
        outwardVariance: pf(bs.books_tax) - pf(g1.gstr1_tax),
        itcVariance: pf(bp.books_itc) - pf(g2.g2b_itc),
        booksOutward: pf(bs.books_tax),
        gstr1: pf(g1.gstr1_tax),
        booksItc: pf(bp.books_itc),
        g2bItc: pf(g2.g2b_itc),
      };
    });

    res.json({ success: true, data: { rows } });
  } catch (e) {
    console.error('Monthly trend error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Top 10 vendors causing ITC gaps
router.get('/dashboard/top-vendors-gaps/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    const result = await pool.query(
      `SELECT b.supplier_gstin, b.supplier_name,
              COUNT(*) as inv_count,
              SUM(b.igst+b.cgst+b.sgst+b.cess) as missing_itc
       FROM books_purchases b
       WHERE b.client_id = $1 AND b.financial_year_id = $2
       AND b.itc_eligible = true
       AND NOT EXISTS (
         SELECT 1 FROM gstr2b_data g
         WHERE g.client_id = b.client_id AND g.financial_year_id = b.financial_year_id
         AND UPPER(TRIM(g.invoice_number)) = UPPER(TRIM(b.invoice_number))
         AND UPPER(TRIM(g.supplier_gstin)) = UPPER(TRIM(b.supplier_gstin))
       )
       GROUP BY b.supplier_gstin, b.supplier_name
       ORDER BY SUM(b.igst+b.cgst+b.sgst+b.cess) DESC
       LIMIT 10`,
      [clientId, financialYearId]
    );

    res.json({ success: true, data: { rows: result.rows } });
  } catch (e) {
    console.error('Top vendors error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Top 10 customers causing outward gaps
router.get('/dashboard/top-customers-gaps/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    const result = await pool.query(
      `SELECT b.customer_gstin, b.customer_name,
              COUNT(*) as inv_count,
              SUM(b.igst+b.cgst+b.sgst+b.cess) as missing_tax
       FROM books_sales b
       WHERE b.client_id = $1 AND b.financial_year_id = $2
       AND NOT EXISTS (
         SELECT 1 FROM gstr1_data g
         WHERE g.client_id = b.client_id AND g.financial_year_id = b.financial_year_id
         AND UPPER(TRIM(g.invoice_number)) = UPPER(TRIM(b.invoice_number))
       )
       GROUP BY b.customer_gstin, b.customer_name
       ORDER BY SUM(b.igst+b.cgst+b.sgst+b.cess) DESC
       LIMIT 10`,
      [clientId, financialYearId]
    );

    res.json({ success: true, data: { rows: result.rows } });
  } catch (e) {
    console.error('Top customers error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

module.exports = router;

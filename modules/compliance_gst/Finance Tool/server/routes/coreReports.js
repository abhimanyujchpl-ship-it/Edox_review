const express = require('express');
const router = express.Router();
const pool = require('../config/database');
const authMiddleware = require('../middleware/auth');

router.use(authMiddleware);

// ============================================================
// HELPER FUNCTIONS
// ============================================================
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
// 1) GSTR-1 vs BOOKS (OUTWARD SALES) - Detailed Reports
// ============================================================

// 1a) Missing in GSTR-1 (in Books, not in GSTR-1)
router.get('/gstr1-books/missing-in-gstr1/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    const result = await pool.query(
      `SELECT b.invoice_number, b.book_date as invoice_date, b.customer_gstin, b.customer_name,
              b.taxable_value, b.igst, b.cgst, b.sgst, b.cess, b.rate, b.place_of_supply,
              b.hsn_code, (b.igst + b.cgst + b.sgst + b.cess) as total_tax
       FROM books_sales b
       WHERE b.client_id = $1 AND b.financial_year_id = $2
       AND NOT EXISTS (
         SELECT 1 FROM gstr1_data g
         WHERE g.client_id = b.client_id AND g.financial_year_id = b.financial_year_id
         AND UPPER(TRIM(g.invoice_number)) = UPPER(TRIM(b.invoice_number))
       )
       ORDER BY b.book_date DESC, b.taxable_value DESC`,
      [clientId, financialYearId]
    );

    const rows = result.rows;
    const summary = {
      count: rows.length,
      taxableValue: rows.reduce((s, r) => s + pf(r.taxable_value), 0),
      totalTax: rows.reduce((s, r) => s + pf(r.total_tax), 0),
    };

    res.json({ success: true, data: { rows, summary } });
  } catch (e) {
    console.error('Missing in GSTR-1 error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// 1b) Missing in Books (in GSTR-1, not in Books)
router.get('/gstr1-books/missing-in-books/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    const result = await pool.query(
      `SELECT g.invoice_number, g.invoice_date, g.receiver_gstin, g.receiver_name,
              g.taxable_value, g.igst, g.cgst, g.sgst, g.cess, g.rate, g.place_of_supply,
              g.invoice_type, (g.igst + g.cgst + g.sgst + g.cess) as total_tax
       FROM gstr1_data g
       WHERE g.client_id = $1 AND g.financial_year_id = $2
       AND NOT EXISTS (
         SELECT 1 FROM books_sales b
         WHERE b.client_id = g.client_id AND b.financial_year_id = g.financial_year_id
         AND UPPER(TRIM(b.invoice_number)) = UPPER(TRIM(g.invoice_number))
       )
       ORDER BY g.invoice_date DESC, g.taxable_value DESC`,
      [clientId, financialYearId]
    );

    const rows = result.rows;
    const summary = {
      count: rows.length,
      taxableValue: rows.reduce((s, r) => s + pf(r.taxable_value), 0),
      totalTax: rows.reduce((s, r) => s + pf(r.total_tax), 0),
    };

    res.json({ success: true, data: { rows, summary } });
  } catch (e) {
    console.error('Missing in Books error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// 1c) Value/Tax difference (invoice matched but amounts differ)
router.get('/gstr1-books/value-mismatch/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    const result = await pool.query(
      `SELECT g.invoice_number, g.invoice_date as gstr1_date, b.book_date as books_date,
              g.receiver_gstin, g.receiver_name,
              g.taxable_value as gstr1_taxable, b.taxable_value as books_taxable,
              (g.taxable_value - b.taxable_value) as taxable_diff,
              g.igst as g_igst, g.cgst as g_cgst, g.sgst as g_sgst, g.cess as g_cess,
              b.igst as b_igst, b.cgst as b_cgst, b.sgst as b_sgst, b.cess as b_cess,
              ((g.igst+g.cgst+g.sgst+g.cess) - (b.igst+b.cgst+b.sgst+b.cess)) as tax_diff
       FROM gstr1_data g
       JOIN books_sales b ON UPPER(TRIM(g.invoice_number)) = UPPER(TRIM(b.invoice_number))
            AND g.client_id = b.client_id AND g.financial_year_id = b.financial_year_id
       WHERE g.client_id = $1 AND g.financial_year_id = $2
       AND (ABS(g.taxable_value - b.taxable_value) > 1 
            OR ABS((g.igst+g.cgst+g.sgst+g.cess) - (b.igst+b.cgst+b.sgst+b.cess)) > 1)
       ORDER BY ABS(g.taxable_value - b.taxable_value) DESC`,
      [clientId, financialYearId]
    );

    const rows = result.rows.map(r => ({
      ...r,
      taxableDiff: pf(r.taxable_diff),
      taxDiff: pf(r.tax_diff),
    }));

    res.json({
      success: true,
      data: {
        rows,
        summary: {
          count: rows.length,
          totalTaxableDiff: rows.reduce((s, r) => s + r.taxableDiff, 0),
          totalTaxDiff: rows.reduce((s, r) => s + r.taxDiff, 0),
        }
      }
    });
  } catch (e) {
    console.error('Value mismatch error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// 1d) POS / Place of Supply mismatch
router.get('/gstr1-books/pos-mismatch/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    const result = await pool.query(
      `SELECT g.invoice_number, g.invoice_date, g.receiver_gstin, g.receiver_name,
              g.place_of_supply as gstr1_pos, b.place_of_supply as books_pos,
              g.taxable_value, g.igst, g.cgst, g.sgst
       FROM gstr1_data g
       JOIN books_sales b ON UPPER(TRIM(g.invoice_number)) = UPPER(TRIM(b.invoice_number))
            AND g.client_id = b.client_id AND g.financial_year_id = b.financial_year_id
       WHERE g.client_id = $1 AND g.financial_year_id = $2
       AND COALESCE(UPPER(TRIM(g.place_of_supply)),'') != COALESCE(UPPER(TRIM(b.place_of_supply)),'')
       ORDER BY g.taxable_value DESC`,
      [clientId, financialYearId]
    );

    res.json({ success: true, data: { rows: result.rows, count: result.rows.length } });
  } catch (e) {
    console.error('POS mismatch error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// 1e) Tax type mismatch (IGST vs CGST/SGST)
router.get('/gstr1-books/tax-type-mismatch/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    const result = await pool.query(
      `SELECT g.invoice_number, g.invoice_date, g.receiver_gstin, g.receiver_name,
              g.taxable_value,
              g.igst as g_igst, g.cgst as g_cgst, g.sgst as g_sgst,
              b.igst as b_igst, b.cgst as b_cgst, b.sgst as b_sgst,
              CASE WHEN g.igst > 0 THEN 'IGST' ELSE 'CGST/SGST' END as gstr1_tax_type,
              CASE WHEN b.igst > 0 THEN 'IGST' ELSE 'CGST/SGST' END as books_tax_type
       FROM gstr1_data g
       JOIN books_sales b ON UPPER(TRIM(g.invoice_number)) = UPPER(TRIM(b.invoice_number))
            AND g.client_id = b.client_id AND g.financial_year_id = b.financial_year_id
       WHERE g.client_id = $1 AND g.financial_year_id = $2
       AND ((g.igst > 0 AND b.igst = 0) OR (g.igst = 0 AND b.igst > 0))
       ORDER BY g.taxable_value DESC`,
      [clientId, financialYearId]
    );

    res.json({ success: true, data: { rows: result.rows, count: result.rows.length } });
  } catch (e) {
    console.error('Tax type mismatch error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// 1f) Rate mismatch (same invoice, different rate)
router.get('/gstr1-books/rate-mismatch/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    const result = await pool.query(
      `SELECT g.invoice_number, g.invoice_date, g.receiver_gstin, g.receiver_name,
              g.taxable_value, g.rate as gstr1_rate, b.rate as books_rate,
              g.igst as g_igst, g.cgst as g_cgst, g.sgst as g_sgst,
              b.igst as b_igst, b.cgst as b_cgst, b.sgst as b_sgst
       FROM gstr1_data g
       JOIN books_sales b ON UPPER(TRIM(g.invoice_number)) = UPPER(TRIM(b.invoice_number))
            AND g.client_id = b.client_id AND g.financial_year_id = b.financial_year_id
       WHERE g.client_id = $1 AND g.financial_year_id = $2
       AND COALESCE(g.rate,0) != COALESCE(b.rate,0)
       ORDER BY g.taxable_value DESC`,
      [clientId, financialYearId]
    );

    res.json({ success: true, data: { rows: result.rows, count: result.rows.length } });
  } catch (e) {
    console.error('Rate mismatch error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// 1g) Invoice date / period mismatch
router.get('/gstr1-books/date-mismatch/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    const result = await pool.query(
      `SELECT g.invoice_number, 
              g.invoice_date as gstr1_date, b.book_date as books_date,
              g.return_period as gstr1_period,
              to_char(b.book_date, 'YYYY-MM') as books_period,
              g.receiver_gstin, g.receiver_name, g.taxable_value,
              (g.invoice_date::date - b.book_date::date) as days_diff
       FROM gstr1_data g
       JOIN books_sales b ON UPPER(TRIM(g.invoice_number)) = UPPER(TRIM(b.invoice_number))
            AND g.client_id = b.client_id AND g.financial_year_id = b.financial_year_id
       WHERE g.client_id = $1 AND g.financial_year_id = $2
       AND g.invoice_date::date != b.book_date::date
       ORDER BY ABS(g.invoice_date::date - b.book_date::date) DESC, g.taxable_value DESC`,
      [clientId, financialYearId]
    );

    res.json({ success: true, data: { rows: result.rows, count: result.rows.length } });
  } catch (e) {
    console.error('Date mismatch error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// 1h) Credit Note / Debit Note mismatch
router.get('/gstr1-books/cdn-mismatch/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    // Credit/Debit notes in GSTR-1
    const gstr1Cdn = await pool.query(
      `SELECT invoice_number, invoice_date, receiver_gstin, receiver_name,
              taxable_value, igst, cgst, sgst, cess, invoice_type
       FROM gstr1_data WHERE client_id=$1 AND financial_year_id=$2
       AND (LOWER(invoice_type) LIKE '%cdn%' OR LOWER(invoice_type) LIKE '%credit%' 
            OR LOWER(invoice_type) LIKE '%debit%' OR taxable_value < 0)`,
      [clientId, financialYearId]
    );

    // Negative/CN entries in books
    const booksCdn = await pool.query(
      `SELECT invoice_number, book_date as invoice_date, customer_gstin, customer_name,
              taxable_value, igst, cgst, sgst, cess
       FROM books_sales WHERE client_id=$1 AND financial_year_id=$2
       AND taxable_value < 0`,
      [clientId, financialYearId]
    );

    const gstr1Map = {};
    gstr1Cdn.rows.forEach(r => { gstr1Map[r.invoice_number?.toUpperCase()] = r; });
    const booksMap = {};
    booksCdn.rows.forEach(r => { booksMap[r.invoice_number?.toUpperCase()] = r; });

    const missingInGstr1 = booksCdn.rows.filter(r => !gstr1Map[r.invoice_number?.toUpperCase()]);
    const missingInBooks = gstr1Cdn.rows.filter(r => !booksMap[r.invoice_number?.toUpperCase()]);

    res.json({
      success: true,
      data: {
        gstr1Cdn: gstr1Cdn.rows,
        booksCdn: booksCdn.rows,
        missingInGstr1,
        missingInBooks,
        summary: {
          gstr1Count: gstr1Cdn.rows.length,
          booksCount: booksCdn.rows.length,
          missingInGstr1Count: missingInGstr1.length,
          missingInBooksCount: missingInBooks.length,
        }
      }
    });
  } catch (e) {
    console.error('CDN mismatch error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// 1i) B2B vs B2C classification mismatch
router.get('/gstr1-books/b2b-b2c-mismatch/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    const result = await pool.query(
      `SELECT g.invoice_number, g.invoice_date, g.receiver_gstin, g.receiver_name,
              g.taxable_value,
              CASE WHEN g.receiver_gstin IS NOT NULL AND g.receiver_gstin != '' THEN 'B2B' ELSE 'B2C' END as gstr1_type,
              CASE WHEN b.customer_gstin IS NOT NULL AND b.customer_gstin != '' THEN 'B2B' ELSE 'B2C' END as books_type,
              b.customer_gstin, b.customer_name
       FROM gstr1_data g
       JOIN books_sales b ON UPPER(TRIM(g.invoice_number)) = UPPER(TRIM(b.invoice_number))
            AND g.client_id = b.client_id AND g.financial_year_id = b.financial_year_id
       WHERE g.client_id = $1 AND g.financial_year_id = $2
       AND ((g.receiver_gstin IS NOT NULL AND g.receiver_gstin != '' AND (b.customer_gstin IS NULL OR b.customer_gstin = ''))
            OR (b.customer_gstin IS NOT NULL AND b.customer_gstin != '' AND (g.receiver_gstin IS NULL OR g.receiver_gstin = '')))
       ORDER BY g.taxable_value DESC`,
      [clientId, financialYearId]
    );

    res.json({ success: true, data: { rows: result.rows, count: result.rows.length } });
  } catch (e) {
    console.error('B2B/B2C mismatch error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// 1j) HSN/SAC summary vs Books
router.get('/gstr1-books/hsn-summary/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    const booksHsn = await pool.query(
      `SELECT COALESCE(hsn_code, 'N/A') as hsn, COUNT(*) as count,
              SUM(taxable_value) as taxable, SUM(igst+cgst+sgst+cess) as tax
       FROM books_sales WHERE client_id=$1 AND financial_year_id=$2
       GROUP BY COALESCE(hsn_code, 'N/A') ORDER BY SUM(taxable_value) DESC`,
      [clientId, financialYearId]
    );

    res.json({
      success: true,
      data: {
        hsnSummary: booksHsn.rows.map(r => ({
          hsn: r.hsn,
          count: pi(r.count),
          taxable: pf(r.taxable),
          tax: pf(r.tax),
        })),
        missingHsn: booksHsn.rows.filter(r => r.hsn === 'N/A').reduce((s, r) => s + pi(r.count), 0),
      }
    });
  } catch (e) {
    console.error('HSN summary error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// ============================================================
// 2) GSTR-3B vs GSTR-1 (Outward Liability Control)
// ============================================================

// 2a) Liability summary variance (month-wise, tax-head wise)
router.get('/gstr3b-gstr1/liability-variance/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    const gstr1 = await pool.query(
      `SELECT return_period,
              SUM(taxable_value) as taxable,
              SUM(igst) as igst, SUM(cgst) as cgst, SUM(sgst) as sgst, SUM(cess) as cess
       FROM gstr1_data WHERE client_id=$1 AND financial_year_id=$2
       GROUP BY return_period ORDER BY return_period`,
      [clientId, financialYearId]
    );

    const gstr3b = await pool.query(
      `SELECT return_period,
              outward_taxable_igst as igst, outward_taxable_cgst as cgst,
              outward_taxable_sgst as sgst, outward_taxable_cess as cess
       FROM gstr3b_data WHERE client_id=$1 AND financial_year_id=$2
       ORDER BY return_period`,
      [clientId, financialYearId]
    );

    const periods = new Set([...gstr1.rows.map(r => r.return_period), ...gstr3b.rows.map(r => r.return_period)]);
    const rows = Array.from(periods).sort().map(p => {
      const g1 = gstr1.rows.find(r => r.return_period === p) || {};
      const g3 = gstr3b.rows.find(r => r.return_period === p) || {};
      return {
        period: p,
        gstr1: { taxable: pf(g1.taxable), igst: pf(g1.igst), cgst: pf(g1.cgst), sgst: pf(g1.sgst), cess: pf(g1.cess) },
        gstr3b: { igst: pf(g3.igst), cgst: pf(g3.cgst), sgst: pf(g3.sgst), cess: pf(g3.cess) },
        variance: {
          igst: pf(g1.igst) - pf(g3.igst),
          cgst: pf(g1.cgst) - pf(g3.cgst),
          sgst: pf(g1.sgst) - pf(g3.sgst),
          cess: pf(g1.cess) - pf(g3.cess),
        },
      };
    });

    res.json({ success: true, data: { rows } });
  } catch (e) {
    console.error('3B vs 1 liability error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// 2b) Rate-wise outward reconciliation
router.get('/gstr3b-gstr1/rate-wise/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    const result = await pool.query(
      `SELECT COALESCE(rate, 0) as rate,
              SUM(taxable_value) as taxable,
              SUM(igst+cgst+sgst+cess) as tax,
              COUNT(*) as count
       FROM gstr1_data WHERE client_id=$1 AND financial_year_id=$2
       GROUP BY COALESCE(rate, 0) ORDER BY rate`,
      [clientId, financialYearId]
    );

    res.json({
      success: true,
      data: {
        rows: result.rows.map(r => ({
          rate: pf(r.rate),
          taxable: pf(r.taxable),
          tax: pf(r.tax),
          count: pi(r.count),
        })),
      }
    });
  } catch (e) {
    console.error('Rate-wise error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// 2c) Section-wise comparison (B2B, B2C, exports, NIL/exempt)
router.get('/gstr3b-gstr1/section-wise/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    const result = await pool.query(
      `SELECT 
         CASE 
           WHEN receiver_gstin IS NOT NULL AND receiver_gstin != '' THEN 'B2B'
           WHEN LOWER(invoice_type) LIKE '%export%' THEN 'Exports'
           WHEN LOWER(invoice_type) LIKE '%nil%' OR LOWER(invoice_type) LIKE '%exempt%' THEN 'NIL/Exempt'
           ELSE 'B2C'
         END as section,
         SUM(taxable_value) as taxable,
         SUM(igst+cgst+sgst+cess) as tax,
         COUNT(*) as count
       FROM gstr1_data WHERE client_id=$1 AND financial_year_id=$2
       GROUP BY 
         CASE 
           WHEN receiver_gstin IS NOT NULL AND receiver_gstin != '' THEN 'B2B'
           WHEN LOWER(invoice_type) LIKE '%export%' THEN 'Exports'
           WHEN LOWER(invoice_type) LIKE '%nil%' OR LOWER(invoice_type) LIKE '%exempt%' THEN 'NIL/Exempt'
           ELSE 'B2C'
         END
       ORDER BY taxable DESC`,
      [clientId, financialYearId]
    );

    res.json({ success: true, data: { rows: result.rows } });
  } catch (e) {
    console.error('Section-wise error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// 2d) Top variance drivers
router.get('/gstr3b-gstr1/top-variance/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    // Top invoices by tax amount
    const result = await pool.query(
      `SELECT invoice_number, invoice_date, receiver_gstin, receiver_name,
              taxable_value, (igst+cgst+sgst+cess) as total_tax, invoice_type
       FROM gstr1_data WHERE client_id=$1 AND financial_year_id=$2
       ORDER BY (igst+cgst+sgst+cess) DESC LIMIT 20`,
      [clientId, financialYearId]
    );

    res.json({ success: true, data: { rows: result.rows } });
  } catch (e) {
    console.error('Top variance error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// ============================================================
// 3) GSTR-2B vs BOOKS (ITC / Purchases) - Detailed Reports
// ============================================================

// 3a) ITC in Books but not in 2B
router.get('/gstr2b-books/missing-in-2b/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    const result = await pool.query(
      `SELECT b.invoice_number, b.book_voucher_date as invoice_date, b.supplier_gstin, b.supplier_name,
              b.taxable_value, b.igst, b.cgst, b.sgst, b.cess,
              (b.igst+b.cgst+b.sgst+b.cess) as itc_amount,
              CURRENT_DATE - b.book_voucher_date::date as days_old
       FROM books_purchases b
       WHERE b.client_id = $1 AND b.financial_year_id = $2
       AND b.itc_eligible = true
       AND NOT EXISTS (
         SELECT 1 FROM gstr2b_data g
         WHERE g.client_id = b.client_id AND g.financial_year_id = b.financial_year_id
         AND UPPER(TRIM(g.invoice_number)) = UPPER(TRIM(b.invoice_number))
         AND UPPER(TRIM(g.supplier_gstin)) = UPPER(TRIM(b.supplier_gstin))
       )
       ORDER BY (b.igst+b.cgst+b.sgst+b.cess) DESC`,
      [clientId, financialYearId]
    );

    const rows = result.rows.map(r => ({
      ...r,
      itcAmount: pf(r.itc_amount),
      daysOld: pi(r.days_old),
      ageBucket: pi(r.days_old) > 90 ? '>90 days' : pi(r.days_old) > 60 ? '61-90 days' : pi(r.days_old) > 30 ? '31-60 days' : '0-30 days',
    }));

    res.json({
      success: true,
      data: {
        rows,
        summary: {
          count: rows.length,
          totalItc: rows.reduce((s, r) => s + r.itcAmount, 0),
        }
      }
    });
  } catch (e) {
    console.error('Missing in 2B error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// 3b) ITC in 2B but not in Books
router.get('/gstr2b-books/missing-in-books/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    const result = await pool.query(
      `SELECT g.invoice_number, g.invoice_date, g.supplier_gstin, g.supplier_name,
              g.taxable_value, g.igst, g.cgst, g.sgst, g.cess,
              (g.igst+g.cgst+g.sgst+g.cess) as itc_amount,
              g.itc_availability
       FROM gstr2b_data g
       WHERE g.client_id = $1 AND g.financial_year_id = $2
       AND NOT EXISTS (
         SELECT 1 FROM books_purchases b
         WHERE b.client_id = g.client_id AND b.financial_year_id = g.financial_year_id
         AND UPPER(TRIM(b.invoice_number)) = UPPER(TRIM(g.invoice_number))
         AND UPPER(TRIM(b.supplier_gstin)) = UPPER(TRIM(g.supplier_gstin))
       )
       ORDER BY (g.igst+g.cgst+g.sgst+g.cess) DESC`,
      [clientId, financialYearId]
    );

    res.json({
      success: true,
      data: {
        rows: result.rows,
        summary: {
          count: result.rows.length,
          totalItc: result.rows.reduce((s, r) => s + pf(r.igst) + pf(r.cgst) + pf(r.sgst) + pf(r.cess), 0),
        }
      }
    });
  } catch (e) {
    console.error('Missing in Books (2B) error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// 3c) Matched but amount difference
router.get('/gstr2b-books/amount-mismatch/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    const result = await pool.query(
      `SELECT g.invoice_number, g.invoice_date, g.supplier_gstin, g.supplier_name,
              g.taxable_value as g2b_taxable, b.taxable_value as books_taxable,
              (g.igst+g.cgst+g.sgst+g.cess) as g2b_tax,
              (b.igst+b.cgst+b.sgst+b.cess) as books_tax,
              ((g.igst+g.cgst+g.sgst+g.cess) - (b.igst+b.cgst+b.sgst+b.cess)) as tax_diff
       FROM gstr2b_data g
       JOIN books_purchases b ON UPPER(TRIM(g.invoice_number)) = UPPER(TRIM(b.invoice_number))
            AND UPPER(TRIM(g.supplier_gstin)) = UPPER(TRIM(b.supplier_gstin))
            AND g.client_id = b.client_id AND g.financial_year_id = b.financial_year_id
       WHERE g.client_id = $1 AND g.financial_year_id = $2
       AND ABS((g.igst+g.cgst+g.sgst+g.cess) - (b.igst+b.cgst+b.sgst+b.cess)) > 1
       ORDER BY ABS((g.igst+g.cgst+g.sgst+g.cess) - (b.igst+b.cgst+b.sgst+b.cess)) DESC`,
      [clientId, financialYearId]
    );

    res.json({ success: true, data: { rows: result.rows, count: result.rows.length } });
  } catch (e) {
    console.error('Amount mismatch error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// 3d) Supplier-wise missing ITC summary
router.get('/gstr2b-books/supplier-missing/:clientId', async (req, res) => {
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
       ORDER BY SUM(b.igst+b.cgst+b.sgst+b.cess) DESC`,
      [clientId, financialYearId]
    );

    res.json({ success: true, data: { rows: result.rows } });
  } catch (e) {
    console.error('Supplier missing error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// 3e) Ageing of missing ITC
router.get('/gstr2b-books/itc-ageing/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    const result = await pool.query(
      `SELECT 
         CASE 
           WHEN CURRENT_DATE - b.book_voucher_date::date <= 30 THEN '0-30 days'
           WHEN CURRENT_DATE - b.book_voucher_date::date <= 60 THEN '31-60 days'
           WHEN CURRENT_DATE - b.book_voucher_date::date <= 90 THEN '61-90 days'
           ELSE '>90 days'
         END as age_bucket,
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
       GROUP BY 
         CASE 
           WHEN CURRENT_DATE - b.book_voucher_date::date <= 30 THEN '0-30 days'
           WHEN CURRENT_DATE - b.book_voucher_date::date <= 60 THEN '31-60 days'
           WHEN CURRENT_DATE - b.book_voucher_date::date <= 90 THEN '61-90 days'
           ELSE '>90 days'
         END
       ORDER BY 
         CASE 
           WHEN CURRENT_DATE - b.book_voucher_date::date <= 30 THEN 1
           WHEN CURRENT_DATE - b.book_voucher_date::date <= 60 THEN 2
           WHEN CURRENT_DATE - b.book_voucher_date::date <= 90 THEN 3
           ELSE 4
         END`,
      [clientId, financialYearId]
    );

    res.json({ success: true, data: { rows: result.rows } });
  } catch (e) {
    console.error('ITC ageing error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// ============================================================
// 4) GSTR-3B vs GSTR-2B (ITC Claim Control)
// ============================================================

// 4a) ITC available in 2B vs ITC claimed in 3B
router.get('/gstr3b-gstr2b/itc-comparison/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    const g2b = await pool.query(
      `SELECT return_period,
              SUM(CASE WHEN itc_availability IN ('Y','Yes','Available') THEN igst+cgst+sgst+cess ELSE 0 END) as eligible_itc,
              SUM(igst+cgst+sgst+cess) as total_itc
       FROM gstr2b_data WHERE client_id=$1 AND financial_year_id=$2
       GROUP BY return_period ORDER BY return_period`,
      [clientId, financialYearId]
    );

    const g3b = await pool.query(
      `SELECT return_period,
              itc_igst+itc_cgst+itc_sgst+itc_cess as claimed_itc,
              itc_net_igst+itc_net_cgst+itc_net_sgst+itc_net_cess as net_itc
       FROM gstr3b_data WHERE client_id=$1 AND financial_year_id=$2
       ORDER BY return_period`,
      [clientId, financialYearId]
    );

    const periods = new Set([...g2b.rows.map(r => r.return_period), ...g3b.rows.map(r => r.return_period)]);
    const rows = Array.from(periods).sort().map(p => {
      const b = g2b.rows.find(r => r.return_period === p) || {};
      const t = g3b.rows.find(r => r.return_period === p) || {};
      return {
        period: p,
        available: pf(b.eligible_itc),
        total2b: pf(b.total_itc),
        claimed: pf(t.claimed_itc),
        net: pf(t.net_itc),
        variance: pf(b.eligible_itc) - pf(t.claimed_itc),
      };
    });

    res.json({ success: true, data: { rows } });
  } catch (e) {
    console.error('ITC comparison error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// 4b) Vendor-wise ITC variance
router.get('/gstr3b-gstr2b/vendor-variance/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    const result = await pool.query(
      `SELECT supplier_gstin, supplier_name,
              COUNT(*) as inv_count,
              SUM(igst+cgst+sgst+cess) as total_itc,
              SUM(CASE WHEN itc_availability IN ('Y','Yes','Available') THEN igst+cgst+sgst+cess ELSE 0 END) as eligible_itc
       FROM gstr2b_data WHERE client_id=$1 AND financial_year_id=$2
       GROUP BY supplier_gstin, supplier_name
       ORDER BY SUM(igst+cgst+sgst+cess) DESC LIMIT 50`,
      [clientId, financialYearId]
    );

    res.json({ success: true, data: { rows: result.rows } });
  } catch (e) {
    console.error('Vendor variance error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// ============================================================
// 5) BOOKS vs 3B (Books Control Reports)
// ============================================================

// 5a) Output tax payable as per Books vs 3B filed
router.get('/books-gstr3b/output-comparison/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    const books = await pool.query(
      `SELECT to_char(book_date, 'YYYY-MM') as period,
              SUM(igst) as igst, SUM(cgst) as cgst, SUM(sgst) as sgst, SUM(cess) as cess,
              SUM(taxable_value) as taxable
       FROM books_sales WHERE client_id=$1 AND financial_year_id=$2
       GROUP BY to_char(book_date, 'YYYY-MM') ORDER BY period`,
      [clientId, financialYearId]
    );

    const g3b = await pool.query(
      `SELECT return_period as period,
              outward_taxable_igst as igst, outward_taxable_cgst as cgst,
              outward_taxable_sgst as sgst, outward_taxable_cess as cess
       FROM gstr3b_data WHERE client_id=$1 AND financial_year_id=$2
       ORDER BY return_period`,
      [clientId, financialYearId]
    );

    const periods = new Set([...books.rows.map(r => r.period), ...g3b.rows.map(r => r.period)]);
    const rows = Array.from(periods).sort().map(p => {
      const b = books.rows.find(r => r.period === p) || {};
      const g = g3b.rows.find(r => r.period === p) || {};
      const booksTax = pf(b.igst) + pf(b.cgst) + pf(b.sgst) + pf(b.cess);
      const g3bTax = pf(g.igst) + pf(g.cgst) + pf(g.sgst) + pf(g.cess);
      return {
        period: p,
        books: { taxable: pf(b.taxable), igst: pf(b.igst), cgst: pf(b.cgst), sgst: pf(b.sgst), cess: pf(b.cess), total: booksTax },
        gstr3b: { igst: pf(g.igst), cgst: pf(g.cgst), sgst: pf(g.sgst), cess: pf(g.cess), total: g3bTax },
        variance: booksTax - g3bTax,
      };
    });

    res.json({ success: true, data: { rows } });
  } catch (e) {
    console.error('Output comparison error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// 5b) Net GST payable summary (period-wise)
router.get('/books-gstr3b/net-payable/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    const result = await pool.query(
      `SELECT return_period,
              tax_payable_igst + tax_payable_cgst + tax_payable_sgst + tax_payable_cess as total_payable,
              tax_paid_cash_igst + tax_paid_cash_cgst + tax_paid_cash_sgst + tax_paid_cash_cess as cash_paid,
              tax_paid_itc_igst + tax_paid_itc_cgst + tax_paid_itc_sgst + tax_paid_itc_cess as itc_used,
              interest, late_fee, filing_status
       FROM gstr3b_data WHERE client_id=$1 AND financial_year_id=$2
       ORDER BY return_period`,
      [clientId, financialYearId]
    );

    res.json({ success: true, data: { rows: result.rows } });
  } catch (e) {
    console.error('Net payable error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

module.exports = router;

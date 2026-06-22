const express = require('express');
const router = express.Router();
const pool = require('../config/database');
const authMiddleware = require('../middleware/auth');

router.use(authMiddleware);

// ============================================================
// HELPER: verify client access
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

function pf(v) { return parseFloat(v || 0); }
function pi(v) { return parseInt(v || 0, 10); }

// ============================================================
// 1) GSTR-1 vs BOOKS (OUTWARD) REPORTS
// ============================================================

// 1a) Customer GSTIN-wise variance summary
router.get('/outward/customer-variance/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    const gstr1 = await pool.query(
      `SELECT receiver_gstin, receiver_name,
              COUNT(*) as inv_count,
              COALESCE(SUM(taxable_value),0) as taxable,
              COALESCE(SUM(igst+cgst+sgst+cess),0) as tax
       FROM gstr1_data WHERE client_id=$1 AND financial_year_id=$2
       GROUP BY receiver_gstin, receiver_name`,
      [clientId, financialYearId]
    );

    const books = await pool.query(
      `SELECT customer_gstin, customer_name,
              COUNT(*) as inv_count,
              COALESCE(SUM(taxable_value),0) as taxable,
              COALESCE(SUM(igst+cgst+sgst+cess),0) as tax
       FROM books_sales WHERE client_id=$1 AND financial_year_id=$2
       GROUP BY customer_gstin, customer_name`,
      [clientId, financialYearId]
    );

    // Merge
    const map = {};
    gstr1.rows.forEach(r => {
      const key = (r.receiver_gstin || 'B2C').toUpperCase();
      if (!map[key]) map[key] = { gstin: key, name: r.receiver_name || '', gstr1Count: 0, gstr1Taxable: 0, gstr1Tax: 0, booksCount: 0, booksTaxable: 0, booksTax: 0 };
      map[key].gstr1Count += pi(r.inv_count);
      map[key].gstr1Taxable += pf(r.taxable);
      map[key].gstr1Tax += pf(r.tax);
    });
    books.rows.forEach(r => {
      const key = (r.customer_gstin || 'B2C').toUpperCase();
      if (!map[key]) map[key] = { gstin: key, name: r.customer_name || '', gstr1Count: 0, gstr1Taxable: 0, gstr1Tax: 0, booksCount: 0, booksTaxable: 0, booksTax: 0 };
      if (!map[key].name) map[key].name = r.customer_name || '';
      map[key].booksCount += pi(r.inv_count);
      map[key].booksTaxable += pf(r.taxable);
      map[key].booksTax += pf(r.tax);
    });

    const rows = Object.values(map).map(r => ({
      ...r,
      taxableDiff: r.gstr1Taxable - r.booksTaxable,
      taxDiff: r.gstr1Tax - r.booksTax,
      matchPct: r.booksTaxable > 0 ? Math.round(Math.min(r.gstr1Taxable, r.booksTaxable) / Math.max(r.gstr1Taxable, r.booksTaxable) * 100) : (r.gstr1Taxable === 0 ? 100 : 0),
    })).sort((a, b) => Math.abs(b.taxableDiff) - Math.abs(a.taxableDiff));

    res.json({ success: true, data: { rows } });
  } catch (e) {
    console.error('Customer variance error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// 1b) Invoice series gap report
router.get('/outward/invoice-gaps/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    const invoices = await pool.query(
      `SELECT invoice_number, book_date as invoice_date, invoice_value, taxable_value, 'books' as source
       FROM books_sales WHERE client_id=$1 AND financial_year_id=$2
       UNION ALL
       SELECT invoice_number, invoice_date, invoice_value, taxable_value, 'gstr1' as source
       FROM gstr1_data WHERE client_id=$1 AND financial_year_id=$2
       ORDER BY invoice_number`,
      [clientId, financialYearId]
    );

    // Find duplicates
    const invMap = {};
    invoices.rows.forEach(r => {
      const key = r.invoice_number;
      if (!invMap[key]) invMap[key] = [];
      invMap[key].push(r);
    });

    const duplicates = [];
    const allNumbers = [];

    Object.entries(invMap).forEach(([num, entries]) => {
      const booksEntries = entries.filter(e => e.source === 'books');
      const gstr1Entries = entries.filter(e => e.source === 'gstr1');
      if (booksEntries.length > 1 || gstr1Entries.length > 1) {
        duplicates.push({ invoiceNumber: num, booksCount: booksEntries.length, gstr1Count: gstr1Entries.length, entries });
      }
      allNumbers.push(num);
    });

    // Detect numeric gaps in invoice series
    const numericInvoices = allNumbers
      .map(n => { const m = n.match(/(\d+)$/); return m ? { prefix: n.slice(0, -m[1].length), num: parseInt(m[1], 10), original: n } : null; })
      .filter(Boolean);

    const seriesMap = {};
    numericInvoices.forEach(i => {
      if (!seriesMap[i.prefix]) seriesMap[i.prefix] = [];
      seriesMap[i.prefix].push(i.num);
    });

    const gaps = [];
    Object.entries(seriesMap).forEach(([prefix, nums]) => {
      nums.sort((a, b) => a - b);
      for (let i = 1; i < nums.length; i++) {
        if (nums[i] - nums[i - 1] > 1) {
          const from = nums[i - 1] + 1;
          const to = nums[i] - 1;
          gaps.push({ prefix, from: `${prefix}${from}`, to: `${prefix}${to}`, count: to - from + 1 });
        }
      }
    });

    res.json({
      success: true,
      data: { duplicates, gaps, totalInvoices: allNumbers.length, uniqueCount: Object.keys(invMap).length }
    });
  } catch (e) {
    console.error('Invoice gaps error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// 1c) Rate slab-wise outward summary
router.get('/outward/rate-summary/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    const gstr1 = await pool.query(
      `SELECT COALESCE(rate, 0) as rate,
              COUNT(*) as inv_count,
              COALESCE(SUM(taxable_value),0) as taxable,
              COALESCE(SUM(igst),0) as igst,
              COALESCE(SUM(cgst),0) as cgst,
              COALESCE(SUM(sgst),0) as sgst,
              COALESCE(SUM(cess),0) as cess
       FROM gstr1_data WHERE client_id=$1 AND financial_year_id=$2
       GROUP BY COALESCE(rate, 0) ORDER BY rate`,
      [clientId, financialYearId]
    );

    const books = await pool.query(
      `SELECT COALESCE(rate, 0) as rate,
              COUNT(*) as inv_count,
              COALESCE(SUM(taxable_value),0) as taxable,
              COALESCE(SUM(igst),0) as igst,
              COALESCE(SUM(cgst),0) as cgst,
              COALESCE(SUM(sgst),0) as sgst,
              COALESCE(SUM(cess),0) as cess
       FROM books_sales WHERE client_id=$1 AND financial_year_id=$2
       GROUP BY COALESCE(rate, 0) ORDER BY rate`,
      [clientId, financialYearId]
    );

    const allRates = new Set([...gstr1.rows.map(r => pf(r.rate)), ...books.rows.map(r => pf(r.rate))]);
    const rows = Array.from(allRates).sort((a, b) => a - b).map(rate => {
      const g = gstr1.rows.find(r => pf(r.rate) === rate) || {};
      const b = books.rows.find(r => pf(r.rate) === rate) || {};
      return {
        rate,
        gstr1: { count: pi(g.inv_count), taxable: pf(g.taxable), igst: pf(g.igst), cgst: pf(g.cgst), sgst: pf(g.sgst), cess: pf(g.cess) },
        books: { count: pi(b.inv_count), taxable: pf(b.taxable), igst: pf(b.igst), cgst: pf(b.cgst), sgst: pf(b.sgst), cess: pf(b.cess) },
        taxableDiff: pf(g.taxable) - pf(b.taxable),
        taxDiff: (pf(g.igst) + pf(g.cgst) + pf(g.sgst) + pf(g.cess)) - (pf(b.igst) + pf(b.cgst) + pf(b.sgst) + pf(b.cess)),
      };
    });

    res.json({ success: true, data: { rows } });
  } catch (e) {
    console.error('Rate summary error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// 1d) Tax-head break-up variance
router.get('/outward/tax-head-variance/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    const gstr1 = await pool.query(
      `SELECT return_period,
              COALESCE(SUM(igst),0) as igst, COALESCE(SUM(cgst),0) as cgst,
              COALESCE(SUM(sgst),0) as sgst, COALESCE(SUM(cess),0) as cess,
              COALESCE(SUM(taxable_value),0) as taxable
       FROM gstr1_data WHERE client_id=$1 AND financial_year_id=$2
       GROUP BY return_period ORDER BY return_period`,
      [clientId, financialYearId]
    );

    const books = await pool.query(
      `SELECT to_char(book_date, 'YYYY-MM') as return_period,
              COALESCE(SUM(igst),0) as igst, COALESCE(SUM(cgst),0) as cgst,
              COALESCE(SUM(sgst),0) as sgst, COALESCE(SUM(cess),0) as cess,
              COALESCE(SUM(taxable_value),0) as taxable
       FROM books_sales WHERE client_id=$1 AND financial_year_id=$2
       GROUP BY to_char(book_date, 'YYYY-MM') ORDER BY return_period`,
      [clientId, financialYearId]
    );

    const periods = new Set([...gstr1.rows.map(r => r.return_period), ...books.rows.map(r => r.return_period)]);
    const rows = Array.from(periods).sort().map(p => {
      const g = gstr1.rows.find(r => r.return_period === p) || {};
      const b = books.rows.find(r => r.return_period === p) || {};
      return {
        period: p,
        gstr1: { igst: pf(g.igst), cgst: pf(g.cgst), sgst: pf(g.sgst), cess: pf(g.cess), taxable: pf(g.taxable) },
        books: { igst: pf(b.igst), cgst: pf(b.cgst), sgst: pf(b.sgst), cess: pf(b.cess), taxable: pf(b.taxable) },
        diff: {
          igst: pf(g.igst) - pf(b.igst),
          cgst: pf(g.cgst) - pf(b.cgst),
          sgst: pf(g.sgst) - pf(b.sgst),
          cess: pf(g.cess) - pf(b.cess),
        },
      };
    });

    res.json({ success: true, data: { rows } });
  } catch (e) {
    console.error('Tax head variance error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// 1e) HSN summary mismatch
router.get('/outward/hsn-mismatch/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    // Books HSN data
    const booksHsn = await pool.query(
      `SELECT COALESCE(hsn_code, 'N/A') as hsn,
              COUNT(*) as inv_count,
              COALESCE(SUM(taxable_value),0) as taxable,
              COALESCE(SUM(igst+cgst+sgst+cess),0) as tax
       FROM books_sales WHERE client_id=$1 AND financial_year_id=$2
       GROUP BY COALESCE(hsn_code, 'N/A')`,
      [clientId, financialYearId]
    );

    // GSTR-1 doesn't have explicit HSN column in our schema but raw_data might
    // We'll compare what books have
    const missingHsn = booksHsn.rows.filter(r => r.hsn === 'N/A' || !r.hsn);
    const withHsn = booksHsn.rows.filter(r => r.hsn !== 'N/A' && r.hsn);

    res.json({
      success: true,
      data: {
        hsnSummary: withHsn.map(r => ({ hsn: r.hsn, count: pi(r.inv_count), taxable: pf(r.taxable), tax: pf(r.tax) })),
        missingHsnCount: missingHsn.reduce((s, r) => s + pi(r.inv_count), 0),
        missingHsnValue: missingHsn.reduce((s, r) => s + pf(r.taxable), 0),
      }
    });
  } catch (e) {
    console.error('HSN mismatch error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// 1f) Credit note linkage report
router.get('/outward/credit-notes/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    // Credit/debit notes in GSTR-1 (invoice_type contains CDN/CDNR or negative values)
    const gstr1Notes = await pool.query(
      `SELECT invoice_number, invoice_date, receiver_gstin, receiver_name,
              invoice_value, taxable_value, igst, cgst, sgst, cess, invoice_type
       FROM gstr1_data WHERE client_id=$1 AND financial_year_id=$2
       AND (LOWER(invoice_type) LIKE '%cdn%' OR LOWER(invoice_type) LIKE '%credit%'
            OR LOWER(invoice_type) LIKE '%debit%' OR taxable_value < 0)
       ORDER BY invoice_date`,
      [clientId, financialYearId]
    );

    // Negative entries in books
    const booksNotes = await pool.query(
      `SELECT invoice_number, book_date as invoice_date, customer_gstin, customer_name,
              invoice_value, taxable_value, igst, cgst, sgst, cess
       FROM books_sales WHERE client_id=$1 AND financial_year_id=$2
       AND taxable_value < 0
       ORDER BY book_date`,
      [clientId, financialYearId]
    );

    res.json({
      success: true,
      data: {
        gstr1Notes: gstr1Notes.rows,
        booksNotes: booksNotes.rows,
        gstr1Count: gstr1Notes.rows.length,
        booksCount: booksNotes.rows.length,
        gstr1Total: gstr1Notes.rows.reduce((s, r) => s + pf(r.taxable_value), 0),
        booksTotal: booksNotes.rows.reduce((s, r) => s + pf(r.taxable_value), 0),
      }
    });
  } catch (e) {
    console.error('Credit notes error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// 1g) Document-level rounding difference report
router.get('/outward/rounding-diffs/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    // Find matched invoices with small differences
    const result = await pool.query(
      `SELECT g.invoice_number, g.invoice_date,
              g.taxable_value as gstr1_taxable, b.taxable_value as books_taxable,
              (g.taxable_value - b.taxable_value) as diff,
              g.igst as g_igst, g.cgst as g_cgst, g.sgst as g_sgst,
              b.igst as b_igst, b.cgst as b_cgst, b.sgst as b_sgst,
              g.receiver_gstin, g.receiver_name
       FROM gstr1_data g
       JOIN books_sales b ON g.invoice_number = b.invoice_number 
            AND g.client_id = b.client_id AND g.financial_year_id = b.financial_year_id
       WHERE g.client_id = $1 AND g.financial_year_id = $2
       AND ABS(g.taxable_value - b.taxable_value) BETWEEN 0.01 AND 2.00
       ORDER BY ABS(g.taxable_value - b.taxable_value) DESC`,
      [clientId, financialYearId]
    );

    const rows = result.rows.map(r => ({
      invoiceNumber: r.invoice_number,
      date: r.invoice_date,
      gstin: r.receiver_gstin,
      name: r.receiver_name,
      gstr1Taxable: pf(r.gstr1_taxable),
      booksTaxable: pf(r.books_taxable),
      diff: pf(r.diff),
      taxDiff: (pf(r.g_igst) + pf(r.g_cgst) + pf(r.g_sgst)) - (pf(r.b_igst) + pf(r.b_cgst) + pf(r.b_sgst)),
    }));

    // Bucket rounding diffs
    const buckets = { '0-0.50': 0, '0.50-1.00': 0, '1.00-2.00': 0 };
    rows.forEach(r => {
      const abs = Math.abs(r.diff);
      if (abs <= 0.5) buckets['0-0.50']++;
      else if (abs <= 1) buckets['0.50-1.00']++;
      else buckets['1.00-2.00']++;
    });

    res.json({ success: true, data: { rows, buckets, totalDiff: rows.reduce((s, r) => s + r.diff, 0) } });
  } catch (e) {
    console.error('Rounding diffs error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// 1h) POS vs place mismatch
router.get('/outward/pos-mismatch/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    const result = await pool.query(
      `SELECT g.invoice_number, g.invoice_date, g.receiver_gstin, g.receiver_name,
              g.place_of_supply as gstr1_pos, b.place_of_supply as books_pos,
              g.taxable_value, g.igst, g.cgst, g.sgst
       FROM gstr1_data g
       JOIN books_sales b ON g.invoice_number = b.invoice_number
            AND g.client_id = b.client_id AND g.financial_year_id = b.financial_year_id
       WHERE g.client_id = $1 AND g.financial_year_id = $2
       AND COALESCE(g.place_of_supply,'') != COALESCE(b.place_of_supply,'')
       AND (g.place_of_supply IS NOT NULL OR b.place_of_supply IS NOT NULL)
       ORDER BY g.invoice_date`,
      [clientId, financialYearId]
    );

    res.json({ success: true, data: { rows: result.rows, count: result.rows.length } });
  } catch (e) {
    console.error('POS mismatch error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// ============================================================
// 2) GSTR-3B CONTROL SUITE
// ============================================================

// 2a) 3B vs Books output liability variance
router.get('/gstr3b/liability-variance/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    const gstr3b = await pool.query(
      `SELECT return_period,
              outward_taxable_igst, outward_taxable_cgst, outward_taxable_sgst, outward_taxable_cess,
              outward_zero_rated, outward_nil_rated, outward_exempt,
              tax_payable_igst, tax_payable_cgst, tax_payable_sgst, tax_payable_cess
       FROM gstr3b_data WHERE client_id=$1 AND financial_year_id=$2
       ORDER BY return_period`,
      [clientId, financialYearId]
    );

    const books = await pool.query(
      `SELECT to_char(book_date, 'YYYY-MM') as period,
              COALESCE(SUM(taxable_value),0) as taxable,
              COALESCE(SUM(igst),0) as igst,
              COALESCE(SUM(cgst),0) as cgst,
              COALESCE(SUM(sgst),0) as sgst,
              COALESCE(SUM(cess),0) as cess,
              COUNT(*) as inv_count
       FROM books_sales WHERE client_id=$1 AND financial_year_id=$2
       GROUP BY to_char(book_date, 'YYYY-MM') ORDER BY period`,
      [clientId, financialYearId]
    );

    const periods = new Set([...gstr3b.rows.map(r => r.return_period), ...books.rows.map(r => r.period)]);
    const rows = Array.from(periods).sort().map(p => {
      const g = gstr3b.rows.find(r => r.return_period === p) || {};
      const b = books.rows.find(r => r.period === p) || {};
      const g3bTax = pf(g.outward_taxable_igst) + pf(g.outward_taxable_cgst) + pf(g.outward_taxable_sgst) + pf(g.outward_taxable_cess);
      const booksTax = pf(b.igst) + pf(b.cgst) + pf(b.sgst) + pf(b.cess);
      return {
        period: p,
        gstr3b: {
          igst: pf(g.outward_taxable_igst), cgst: pf(g.outward_taxable_cgst),
          sgst: pf(g.outward_taxable_sgst), cess: pf(g.outward_taxable_cess),
          total: g3bTax,
          zeroRated: pf(g.outward_zero_rated), nilRated: pf(g.outward_nil_rated), exempt: pf(g.outward_exempt),
        },
        books: { igst: pf(b.igst), cgst: pf(b.cgst), sgst: pf(b.sgst), cess: pf(b.cess), total: booksTax, taxable: pf(b.taxable), invCount: pi(b.inv_count) },
        variance: g3bTax - booksTax,
      };
    });

    res.json({ success: true, data: { rows } });
  } catch (e) {
    console.error('3B liability variance error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// 2b) 3B tax-head utilisation
router.get('/gstr3b/tax-utilisation/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    const result = await pool.query(
      `SELECT return_period,
              tax_payable_igst, tax_payable_cgst, tax_payable_sgst, tax_payable_cess,
              tax_paid_cash_igst, tax_paid_cash_cgst, tax_paid_cash_sgst, tax_paid_cash_cess,
              tax_paid_itc_igst, tax_paid_itc_cgst, tax_paid_itc_sgst, tax_paid_itc_cess,
              itc_igst, itc_cgst, itc_sgst, itc_cess,
              itc_net_igst, itc_net_cgst, itc_net_sgst, itc_net_cess,
              interest, late_fee
       FROM gstr3b_data WHERE client_id=$1 AND financial_year_id=$2
       ORDER BY return_period`,
      [clientId, financialYearId]
    );

    const rows = result.rows.map(r => ({
      period: r.return_period,
      payable: { igst: pf(r.tax_payable_igst), cgst: pf(r.tax_payable_cgst), sgst: pf(r.tax_payable_sgst), cess: pf(r.tax_payable_cess) },
      paidCash: { igst: pf(r.tax_paid_cash_igst), cgst: pf(r.tax_paid_cash_cgst), sgst: pf(r.tax_paid_cash_sgst), cess: pf(r.tax_paid_cash_cess) },
      paidItc: { igst: pf(r.tax_paid_itc_igst), cgst: pf(r.tax_paid_itc_cgst), sgst: pf(r.tax_paid_itc_sgst), cess: pf(r.tax_paid_itc_cess) },
      itcAvailed: { igst: pf(r.itc_igst), cgst: pf(r.itc_cgst), sgst: pf(r.itc_sgst), cess: pf(r.itc_cess) },
      itcNet: { igst: pf(r.itc_net_igst), cgst: pf(r.itc_net_cgst), sgst: pf(r.itc_net_sgst), cess: pf(r.itc_net_cess) },
      interest: pf(r.interest),
      lateFee: pf(r.late_fee),
    }));

    res.json({ success: true, data: { rows } });
  } catch (e) {
    console.error('Tax utilisation error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// 2c) Month trend report (liability movement)
router.get('/gstr3b/trend/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    const gstr3b = await pool.query(
      `SELECT return_period,
              outward_taxable_igst + outward_taxable_cgst + outward_taxable_sgst + outward_taxable_cess as total_tax,
              tax_payable_igst + tax_payable_cgst + tax_payable_sgst + tax_payable_cess as total_payable,
              tax_paid_cash_igst + tax_paid_cash_cgst + tax_paid_cash_sgst + tax_paid_cash_cess as cash_paid,
              tax_paid_itc_igst + tax_paid_itc_cgst + tax_paid_itc_sgst + tax_paid_itc_cess as itc_used,
              itc_net_igst + itc_net_cgst + itc_net_sgst + itc_net_cess as net_itc,
              filing_status
       FROM gstr3b_data WHERE client_id=$1 AND financial_year_id=$2
       ORDER BY return_period`,
      [clientId, financialYearId]
    );

    const books = await pool.query(
      `SELECT to_char(book_date, 'YYYY-MM') as period,
              COALESCE(SUM(igst+cgst+sgst+cess),0) as books_tax
       FROM books_sales WHERE client_id=$1 AND financial_year_id=$2
       GROUP BY to_char(book_date, 'YYYY-MM') ORDER BY period`,
      [clientId, financialYearId]
    );

    const booksMap = {};
    books.rows.forEach(r => { booksMap[r.period] = pf(r.books_tax); });

    const rows = gstr3b.rows.map(r => ({
      period: r.return_period,
      totalTax: pf(r.total_tax),
      totalPayable: pf(r.total_payable),
      cashPaid: pf(r.cash_paid),
      itcUsed: pf(r.itc_used),
      netItc: pf(r.net_itc),
      booksTax: booksMap[r.return_period] || 0,
      variance: pf(r.total_tax) - (booksMap[r.return_period] || 0),
      filingStatus: r.filing_status,
    }));

    res.json({ success: true, data: { rows } });
  } catch (e) {
    console.error('3B trend error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// ============================================================
// 3) 2B vs BOOKS (ITC SIDE)
// ============================================================

// 3a) Vendor compliance scorecard
router.get('/inward/vendor-scorecard/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    const gstr2b = await pool.query(
      `SELECT supplier_gstin, supplier_name,
              COUNT(*) as inv_count,
              COALESCE(SUM(taxable_value),0) as taxable,
              COALESCE(SUM(igst+cgst+sgst+cess),0) as tax
       FROM gstr2b_data WHERE client_id=$1 AND financial_year_id=$2
       GROUP BY supplier_gstin, supplier_name`,
      [clientId, financialYearId]
    );

    const books = await pool.query(
      `SELECT supplier_gstin, supplier_name,
              COUNT(*) as inv_count,
              COALESCE(SUM(taxable_value),0) as taxable,
              COALESCE(SUM(igst+cgst+sgst+cess),0) as tax
       FROM books_purchases WHERE client_id=$1 AND financial_year_id=$2
       GROUP BY supplier_gstin, supplier_name`,
      [clientId, financialYearId]
    );

    const map = {};
    gstr2b.rows.forEach(r => {
      const key = (r.supplier_gstin || 'UNKNOWN').toUpperCase();
      if (!map[key]) map[key] = { gstin: key, name: r.supplier_name || '', in2b: 0, in2bValue: 0, in2bTax: 0, inBooks: 0, inBooksValue: 0, inBooksTax: 0 };
      map[key].in2b += pi(r.inv_count);
      map[key].in2bValue += pf(r.taxable);
      map[key].in2bTax += pf(r.tax);
    });
    books.rows.forEach(r => {
      const key = (r.supplier_gstin || 'UNKNOWN').toUpperCase();
      if (!map[key]) map[key] = { gstin: key, name: r.supplier_name || '', in2b: 0, in2bValue: 0, in2bTax: 0, inBooks: 0, inBooksValue: 0, inBooksTax: 0 };
      if (!map[key].name) map[key].name = r.supplier_name || '';
      map[key].inBooks += pi(r.inv_count);
      map[key].inBooksValue += pf(r.taxable);
      map[key].inBooksTax += pf(r.tax);
    });

    const rows = Object.values(map).map(r => {
      const maxCount = Math.max(r.in2b, r.inBooks);
      const matchedCount = Math.min(r.in2b, r.inBooks);
      return {
        ...r,
        matchPct: maxCount > 0 ? Math.round(matchedCount / maxCount * 100) : 100,
        missingIn2b: Math.max(0, r.inBooks - r.in2b),
        missingInBooks: Math.max(0, r.in2b - r.inBooks),
        itcAtRisk: Math.max(0, r.inBooksTax - r.in2bTax),
      };
    }).sort((a, b) => b.itcAtRisk - a.itcAtRisk);

    res.json({ success: true, data: { rows } });
  } catch (e) {
    console.error('Vendor scorecard error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// 3b) ITC at risk list
router.get('/inward/itc-at-risk/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    // Invoices in books but NOT in 2B
    const result = await pool.query(
      `SELECT bp.invoice_number, COALESCE(bp.book_voucher_date, bp.invoice_date) as invoice_date, bp.supplier_gstin, bp.supplier_name,
              bp.taxable_value, bp.igst, bp.cgst, bp.sgst, bp.cess,
              bp.igst + bp.cgst + bp.sgst + bp.cess as itc_amount,
              CURRENT_DATE - COALESCE(bp.book_voucher_date, bp.invoice_date) as days_old
       FROM books_purchases bp
       WHERE bp.client_id = $1 AND bp.financial_year_id = $2
       AND bp.itc_eligible = true
       AND NOT EXISTS (
         SELECT 1 FROM gstr2b_data g2
         WHERE g2.client_id = bp.client_id
         AND g2.financial_year_id = bp.financial_year_id
         AND UPPER(g2.invoice_number) = UPPER(bp.invoice_number)
         AND UPPER(g2.supplier_gstin) = UPPER(bp.supplier_gstin)
       )
       ORDER BY (bp.igst + bp.cgst + bp.sgst + bp.cess) DESC`,
      [clientId, financialYearId]
    );

    const rows = result.rows.map(r => ({
      ...r,
      itcAmount: pf(r.itc_amount),
      daysOld: pi(r.days_old),
      ageBucket: pi(r.days_old) > 90 ? '>90 days' : pi(r.days_old) > 60 ? '60-90 days' : pi(r.days_old) > 30 ? '30-60 days' : '<30 days',
    }));

    const summary = {
      totalAtRisk: rows.reduce((s, r) => s + r.itcAmount, 0),
      count: rows.length,
      over90: rows.filter(r => r.daysOld > 90).length,
      over60: rows.filter(r => r.daysOld > 60 && r.daysOld <= 90).length,
      over30: rows.filter(r => r.daysOld > 30 && r.daysOld <= 60).length,
      under30: rows.filter(r => r.daysOld <= 30).length,
    };

    res.json({ success: true, data: { rows, summary } });
  } catch (e) {
    console.error('ITC at risk error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// 3c) Duplicate ITC claim risk
router.get('/inward/duplicate-itc/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    const result = await pool.query(
      `SELECT invoice_number, supplier_gstin, supplier_name, book_voucher_date as invoice_date,
              COUNT(*) as claim_count,
              SUM(taxable_value) as total_taxable,
              SUM(igst+cgst+sgst+cess) as total_tax
       FROM books_purchases WHERE client_id=$1 AND financial_year_id=$2
       GROUP BY invoice_number, supplier_gstin, supplier_name, book_voucher_date
       HAVING COUNT(*) > 1
       ORDER BY SUM(igst+cgst+sgst+cess) DESC`,
      [clientId, financialYearId]
    );

    res.json({
      success: true,
      data: {
        rows: result.rows.map(r => ({ ...r, claimCount: pi(r.claim_count), totalTaxable: pf(r.total_taxable), totalTax: pf(r.total_tax) })),
        totalDuplicateTax: result.rows.reduce((s, r) => s + pf(r.total_tax) * (pi(r.claim_count) - 1) / pi(r.claim_count), 0),
      }
    });
  } catch (e) {
    console.error('Duplicate ITC error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// 3d) Vendor GSTIN master mismatch
router.get('/inward/vendor-gstin-mismatch/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    // Vendors in books with different name in 2B for same GSTIN
    const result = await pool.query(
      `SELECT DISTINCT bp.supplier_gstin,
              bp.supplier_name as books_name,
              g2.supplier_name as portal_name,
              COUNT(DISTINCT bp.invoice_number) as books_inv_count,
              COALESCE(SUM(bp.taxable_value), 0) as books_value
       FROM books_purchases bp
       JOIN gstr2b_data g2 ON UPPER(bp.supplier_gstin) = UPPER(g2.supplier_gstin)
            AND bp.client_id = g2.client_id AND bp.financial_year_id = g2.financial_year_id
       WHERE bp.client_id = $1 AND bp.financial_year_id = $2
       AND UPPER(TRIM(bp.supplier_name)) != UPPER(TRIM(g2.supplier_name))
       GROUP BY bp.supplier_gstin, bp.supplier_name, g2.supplier_name
       ORDER BY COALESCE(SUM(bp.taxable_value), 0) DESC`,
      [clientId, financialYearId]
    );

    res.json({ success: true, data: { rows: result.rows, count: result.rows.length } });
  } catch (e) {
    console.error('Vendor GSTIN mismatch error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// ============================================================
// 4) 2B vs 3B (ITC CLAIM CONTROLS)
// ============================================================

// 4a) ITC available vs claimed month-wise
router.get('/itc-control/available-vs-claimed/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    // 2B available ITC by period
    const available = await pool.query(
      `SELECT return_period,
              COALESCE(SUM(CASE WHEN itc_availability IN ('Y','Yes','Available') THEN igst+cgst+sgst+cess ELSE 0 END),0) as eligible_itc,
              COALESCE(SUM(igst+cgst+sgst+cess),0) as total_itc,
              COUNT(*) as inv_count
       FROM gstr2b_data WHERE client_id=$1 AND financial_year_id=$2
       GROUP BY return_period ORDER BY return_period`,
      [clientId, financialYearId]
    );

    // 3B claimed ITC by period
    const claimed = await pool.query(
      `SELECT return_period,
              itc_igst + itc_cgst + itc_sgst + itc_cess as total_claimed,
              itc_net_igst + itc_net_cgst + itc_net_sgst + itc_net_cess as net_claimed,
              itc_reversed_igst + itc_reversed_cgst + itc_reversed_sgst + itc_reversed_cess as reversed,
              itc_ineligible_igst + itc_ineligible_cgst + itc_ineligible_sgst + itc_ineligible_cess as ineligible
       FROM gstr3b_data WHERE client_id=$1 AND financial_year_id=$2
       ORDER BY return_period`,
      [clientId, financialYearId]
    );

    const periods = new Set([...available.rows.map(r => r.return_period), ...claimed.rows.map(r => r.return_period)]);
    const rows = Array.from(periods).sort().map(p => {
      const a = available.rows.find(r => r.return_period === p) || {};
      const c = claimed.rows.find(r => r.return_period === p) || {};
      return {
        period: p,
        available: pf(a.eligible_itc),
        totalIn2b: pf(a.total_itc),
        invCount: pi(a.inv_count),
        claimed: pf(c.total_claimed),
        netClaimed: pf(c.net_claimed),
        reversed: pf(c.reversed),
        ineligible: pf(c.ineligible),
        variance: pf(a.eligible_itc) - pf(c.total_claimed),
      };
    });

    res.json({ success: true, data: { rows } });
  } catch (e) {
    console.error('ITC available vs claimed error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// 4b) ITC variance heatmap (vendor x month)
router.get('/itc-control/heatmap/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    const result = await pool.query(
      `SELECT supplier_gstin, supplier_name, return_period,
              COALESCE(SUM(igst+cgst+sgst+cess),0) as itc
       FROM gstr2b_data WHERE client_id=$1 AND financial_year_id=$2
       GROUP BY supplier_gstin, supplier_name, return_period
       ORDER BY supplier_gstin, return_period`,
      [clientId, financialYearId]
    );

    // Pivot: vendor -> { period: itc }
    const vendors = {};
    const allPeriods = new Set();
    result.rows.forEach(r => {
      const key = r.supplier_gstin || 'UNKNOWN';
      if (!vendors[key]) vendors[key] = { gstin: key, name: r.supplier_name, periods: {} };
      vendors[key].periods[r.return_period] = pf(r.itc);
      allPeriods.add(r.return_period);
    });

    res.json({
      success: true,
      data: {
        vendors: Object.values(vendors).sort((a, b) => {
          const aTotal = Object.values(a.periods).reduce((s, v) => s + v, 0);
          const bTotal = Object.values(b.periods).reduce((s, v) => s + v, 0);
          return bTotal - aTotal;
        }).slice(0, 50), // Top 50 vendors
        periods: Array.from(allPeriods).sort(),
      }
    });
  } catch (e) {
    console.error('ITC heatmap error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// ============================================================
// 7) CROSS-SOURCE AUDIT REPORTS
// ============================================================

// 7a) 3-way match outward (Books vs GSTR-1)
router.get('/audit/three-way-outward/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    // All outward invoices from both sources
    const gstr1 = await pool.query(
      `SELECT invoice_number, invoice_date, receiver_gstin, receiver_name,
              taxable_value, igst, cgst, sgst, cess, invoice_value, rate, place_of_supply
       FROM gstr1_data WHERE client_id=$1 AND financial_year_id=$2`,
      [clientId, financialYearId]
    );
    const books = await pool.query(
      `SELECT invoice_number, book_date as invoice_date, customer_gstin, customer_name,
              taxable_value, igst, cgst, sgst, cess, invoice_value, rate, place_of_supply, hsn_code
       FROM books_sales WHERE client_id=$1 AND financial_year_id=$2`,
      [clientId, financialYearId]
    );

    const gMap = {};
    gstr1.rows.forEach(r => { gMap[r.invoice_number] = r; });
    const bMap = {};
    books.rows.forEach(r => { bMap[r.invoice_number] = r; });

    const allInvs = new Set([...Object.keys(gMap), ...Object.keys(bMap)]);
    const matched = [], onlyGstr1 = [], onlyBooks = [], mismatched = [];

    allInvs.forEach(inv => {
      const g = gMap[inv];
      const b = bMap[inv];
      if (g && b) {
        const taxDiff = Math.abs((pf(g.igst)+pf(g.cgst)+pf(g.sgst)) - (pf(b.igst)+pf(b.cgst)+pf(b.sgst)));
        const valDiff = Math.abs(pf(g.taxable_value) - pf(b.taxable_value));
        if (valDiff < 1 && taxDiff < 1) {
          matched.push({ invoice: inv, gstr1: g, books: b, status: 'Matched' });
        } else {
          mismatched.push({ invoice: inv, gstr1: g, books: b, status: 'Mismatched', valDiff, taxDiff });
        }
      } else if (g) {
        onlyGstr1.push({ invoice: inv, gstr1: g, status: 'Only in GSTR-1' });
      } else {
        onlyBooks.push({ invoice: inv, books: b, status: 'Only in Books' });
      }
    });

    res.json({
      success: true,
      data: {
        summary: {
          total: allInvs.size, matched: matched.length,
          mismatched: mismatched.length, onlyGstr1: onlyGstr1.length, onlyBooks: onlyBooks.length,
          matchPct: allInvs.size > 0 ? Math.round(matched.length / allInvs.size * 100) : 0,
        },
        matched: matched.slice(0, 200),
        mismatched,
        onlyGstr1,
        onlyBooks,
      }
    });
  } catch (e) {
    console.error('3-way outward error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// 7b) 3-way match inward (Books vs 2B)
router.get('/audit/three-way-inward/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    const gstr2b = await pool.query(
      `SELECT invoice_number, invoice_date, supplier_gstin, supplier_name,
              taxable_value, igst, cgst, sgst, cess, invoice_value, place_of_supply, itc_availability
       FROM gstr2b_data WHERE client_id=$1 AND financial_year_id=$2`,
      [clientId, financialYearId]
    );
    const books = await pool.query(
      `SELECT invoice_number, book_voucher_date as invoice_date, supplier_gstin, supplier_name,
              taxable_value, igst, cgst, sgst, cess, invoice_value, place_of_supply, hsn_code, itc_eligible
       FROM books_purchases WHERE client_id=$1 AND financial_year_id=$2`,
      [clientId, financialYearId]
    );

    const gMap = {};
    gstr2b.rows.forEach(r => { const k = `${(r.supplier_gstin||'').toUpperCase()}_${r.invoice_number}`; gMap[k] = r; });
    const bMap = {};
    books.rows.forEach(r => { const k = `${(r.supplier_gstin||'').toUpperCase()}_${r.invoice_number}`; bMap[k] = r; });

    const allKeys = new Set([...Object.keys(gMap), ...Object.keys(bMap)]);
    const matched = [], only2b = [], onlyBooks = [], mismatched = [];

    allKeys.forEach(key => {
      const g = gMap[key];
      const b = bMap[key];
      if (g && b) {
        const valDiff = Math.abs(pf(g.taxable_value) - pf(b.taxable_value));
        const taxDiff = Math.abs((pf(g.igst)+pf(g.cgst)+pf(g.sgst)) - (pf(b.igst)+pf(b.cgst)+pf(b.sgst)));
        if (valDiff < 1 && taxDiff < 1) {
          matched.push({ key, gstr2b: g, books: b, status: 'Matched' });
        } else {
          mismatched.push({ key, gstr2b: g, books: b, status: 'Mismatched', valDiff, taxDiff });
        }
      } else if (g) {
        only2b.push({ key, gstr2b: g, status: 'Only in 2B' });
      } else {
        onlyBooks.push({ key, books: b, status: 'Only in Books' });
      }
    });

    res.json({
      success: true,
      data: {
        summary: {
          total: allKeys.size, matched: matched.length,
          mismatched: mismatched.length, only2b: only2b.length, onlyBooks: onlyBooks.length,
          matchPct: allKeys.size > 0 ? Math.round(matched.length / allKeys.size * 100) : 0,
        },
        matched: matched.slice(0, 200),
        mismatched,
        only2b,
        onlyBooks,
      }
    });
  } catch (e) {
    console.error('3-way inward error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// 7c) Duplicate outward invoice detection
router.get('/audit/duplicate-outward/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    const gstr1Dups = await pool.query(
      `SELECT invoice_number, invoice_date, receiver_gstin, COUNT(*) as dup_count,
              SUM(taxable_value) as total_taxable, SUM(igst+cgst+sgst+cess) as total_tax
       FROM gstr1_data WHERE client_id=$1 AND financial_year_id=$2
       GROUP BY invoice_number, invoice_date, receiver_gstin
       HAVING COUNT(*) > 1
       ORDER BY SUM(taxable_value) DESC`,
      [clientId, financialYearId]
    );

    const booksDups = await pool.query(
      `SELECT invoice_number, book_date as invoice_date, customer_gstin, COUNT(*) as dup_count,
              SUM(taxable_value) as total_taxable, SUM(igst+cgst+sgst+cess) as total_tax
       FROM books_sales WHERE client_id=$1 AND financial_year_id=$2
       GROUP BY invoice_number, book_date, customer_gstin
       HAVING COUNT(*) > 1
       ORDER BY SUM(taxable_value) DESC`,
      [clientId, financialYearId]
    );

    res.json({
      success: true,
      data: {
        gstr1Duplicates: gstr1Dups.rows,
        booksDuplicates: booksDups.rows,
        gstr1DupCount: gstr1Dups.rows.length,
        booksDupCount: booksDups.rows.length,
      }
    });
  } catch (e) {
    console.error('Duplicate outward error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// 7d) Unusual tax pattern report
router.get('/audit/unusual-patterns/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    // Zero tax on taxable value
    const zeroTaxOutward = await pool.query(
      `SELECT invoice_number, invoice_date, receiver_gstin, receiver_name,
              taxable_value, rate, igst, cgst, sgst, 'GSTR-1' as source
       FROM gstr1_data WHERE client_id=$1 AND financial_year_id=$2
       AND taxable_value > 0 AND (igst+cgst+sgst) = 0 AND COALESCE(rate,0) > 0
       UNION ALL
       SELECT invoice_number, book_date as invoice_date, customer_gstin, customer_name,
              taxable_value, rate, igst, cgst, sgst, 'Books' as source
       FROM books_sales WHERE client_id=$1 AND financial_year_id=$2
       AND taxable_value > 0 AND (igst+cgst+sgst) = 0 AND COALESCE(rate,0) > 0
       ORDER BY taxable_value DESC`,
      [clientId, financialYearId]
    );

    // Rate anomalies (rate doesn't match standard slabs)
    const standardRates = [0, 0.1, 0.25, 1, 1.5, 3, 5, 6, 7.5, 12, 14, 18, 28];
    const rateAnomalies = await pool.query(
      `SELECT invoice_number, invoice_date, receiver_gstin, receiver_name,
              taxable_value, rate, igst, cgst, sgst, 'GSTR-1' as source
       FROM gstr1_data WHERE client_id=$1 AND financial_year_id=$2
       AND rate IS NOT NULL AND rate NOT IN (${standardRates.join(',')})
       UNION ALL
       SELECT invoice_number, book_date as invoice_date, customer_gstin, customer_name,
              taxable_value, rate, igst, cgst, sgst, 'Books' as source
       FROM books_sales WHERE client_id=$1 AND financial_year_id=$2
       AND rate IS NOT NULL AND rate NOT IN (${standardRates.join(',')})
       ORDER BY taxable_value DESC`,
      [clientId, financialYearId]
    );

    res.json({
      success: true,
      data: {
        zeroTax: zeroTaxOutward.rows,
        rateAnomalies: rateAnomalies.rows,
        zeroTaxCount: zeroTaxOutward.rows.length,
        anomalyCount: rateAnomalies.rows.length,
      }
    });
  } catch (e) {
    console.error('Unusual patterns error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// 7e) GSTIN validity & state mismatch
router.get('/audit/gstin-validity/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;
    if (!await verifyAccess(clientId, req.user.id)) return res.status(403).json({ success: false });

    const gstinRegex = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

    // Outward GSTIN checks
    const outward = await pool.query(
      `SELECT DISTINCT receiver_gstin, receiver_name, place_of_supply,
              COUNT(*) as inv_count, SUM(taxable_value) as total_value
       FROM gstr1_data WHERE client_id=$1 AND financial_year_id=$2
       AND receiver_gstin IS NOT NULL AND receiver_gstin != ''
       GROUP BY receiver_gstin, receiver_name, place_of_supply`,
      [clientId, financialYearId]
    );

    // Inward GSTIN checks
    const inward = await pool.query(
      `SELECT DISTINCT supplier_gstin, supplier_name, place_of_supply,
              COUNT(*) as inv_count, SUM(taxable_value) as total_value
       FROM books_purchases WHERE client_id=$1 AND financial_year_id=$2
       AND supplier_gstin IS NOT NULL AND supplier_gstin != ''
       GROUP BY supplier_gstin, supplier_name, place_of_supply`,
      [clientId, financialYearId]
    );

    const issues = [];

    [...outward.rows, ...inward.rows].forEach(r => {
      const gstin = r.receiver_gstin || r.supplier_gstin;
      const name = r.receiver_name || r.supplier_name;
      const pos = r.place_of_supply;

      if (!gstinRegex.test(gstin)) {
        issues.push({ gstin, name, issue: 'Invalid GSTIN format', invCount: pi(r.inv_count), value: pf(r.total_value) });
      }

      // State code mismatch
      if (gstin && pos) {
        const gstinState = gstin.substring(0, 2);
        const posNum = (pos.match(/^(\d{2})/) || [])[1];
        if (posNum && gstinState !== posNum) {
          issues.push({ gstin, name, issue: `GSTIN state (${gstinState}) ≠ POS (${posNum})`, invCount: pi(r.inv_count), value: pf(r.total_value) });
        }
      }
    });

    res.json({ success: true, data: { issues, count: issues.length } });
  } catch (e) {
    console.error('GSTIN validity error:', e);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

module.exports = router;

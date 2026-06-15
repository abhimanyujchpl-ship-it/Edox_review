const express = require('express');
const pool = require('../config/database');
const authMiddleware = require('../middleware/auth');

const router = express.Router();
router.use(authMiddleware);

// Helper to verify client access
const verifyAccess = async (clientId, userId) => {
  const result = await pool.query(
    `SELECT c.id FROM clients c
     JOIN workspace_members wm ON c.workspace_id = wm.workspace_id
     WHERE c.id = $1 AND wm.user_id = $2`,
    [clientId, userId]
  );
  return result.rows.length > 0;
};

// Levenshtein distance for fuzzy matching
const levenshtein = (a, b) => {
  if (!a || !b) return Math.max(a?.length || 0, b?.length || 0);
  const matrix = [];
  for (let i = 0; i <= b.length; i++) matrix[i] = [i];
  for (let j = 0; j <= a.length; j++) matrix[0][j] = j;
  for (let i = 1; i <= b.length; i++) {
    for (let j = 1; j <= a.length; j++) {
      matrix[i][j] = b[i-1] === a[j-1] 
        ? matrix[i-1][j-1]
        : Math.min(matrix[i-1][j-1] + 1, matrix[i][j-1] + 1, matrix[i-1][j] + 1);
    }
  }
  return matrix[b.length][a.length];
};

// Calculate similarity percentage
const similarity = (a, b) => {
  if (!a && !b) return 100;
  if (!a || !b) return 0;
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 100;
  return ((maxLen - levenshtein(a.toString().toUpperCase(), b.toString().toUpperCase())) / maxLen) * 100;
};

const normalizeInvoiceNumber = (invoiceNo) => {
  if (!invoiceNo) return '';
  return invoiceNo.toString().trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
};

const normalizeGstin = (gstin) => {
  if (!gstin) return '';
  return gstin.toString().trim().toUpperCase();
};

const GST_STATE_CODE_TO_NAME = {
  '01': 'Jammu and Kashmir',
  '02': 'Himachal Pradesh',
  '03': 'Punjab',
  '04': 'Chandigarh',
  '05': 'Uttarakhand',
  '06': 'Haryana',
  '07': 'Delhi',
  '08': 'Rajasthan',
  '09': 'Uttar Pradesh',
  '10': 'Bihar',
  '11': 'Sikkim',
  '12': 'Arunachal Pradesh',
  '13': 'Nagaland',
  '14': 'Manipur',
  '15': 'Mizoram',
  '16': 'Tripura',
  '17': 'Meghalaya',
  '18': 'Assam',
  '19': 'West Bengal',
  '20': 'Jharkhand',
  '21': 'Odisha',
  '22': 'Chhattisgarh',
  '23': 'Madhya Pradesh',
  '24': 'Gujarat',
  '26': 'Dadra and Nagar Haveli and Daman and Diu',
  '27': 'Maharashtra',
  '28': 'Andhra Pradesh (Old)',
  '29': 'Karnataka',
  '30': 'Goa',
  '31': 'Lakshadweep',
  '32': 'Kerala',
  '33': 'Tamil Nadu',
  '34': 'Puducherry',
  '35': 'Andaman and Nicobar Islands',
  '36': 'Telangana',
  '37': 'Andhra Pradesh',
  '38': 'Ladakh',
  '96': 'Foreign Country',
  '97': 'Other Territory',
};

const normalizeGstStateText = (value) =>
  String(value || '')
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/\([^)]*\)/g, '')
    .replace(/[^a-z0-9]+/g, '')
    .trim();

const GST_STATE_NAME_TO_CODE = Object.entries(GST_STATE_CODE_TO_NAME).reduce((acc, [code, name]) => {
  acc[normalizeGstStateText(name)] = code;
  return acc;
}, {});

const normalizeGstStateCode = (value) => {
  const text = String(value || '').trim();
  if (!text) return null;
  const codeMatch = text.match(/^(\d{1,2})(?:\s*[-\u2013]\s*.*)?$/);
  if (codeMatch) {
    const code = codeMatch[1].padStart(2, '0');
    if (GST_STATE_CODE_TO_NAME[code]) return code;
  }
  const normalized = normalizeGstStateText(text.replace(/^\d{1,2}\s*[-\u2013]\s*/, ''));
  return GST_STATE_NAME_TO_CODE[normalized] || null;
};

const formatGstPlaceOfSupply = (value) => {
  const text = String(value || '').trim();
  const code = normalizeGstStateCode(text);
  if (code) return `${code} - ${GST_STATE_CODE_TO_NAME[code]}`;
  return text;
};

const gstPlaceOfSupplyKey = (value) => {
  const code = normalizeGstStateCode(value);
  if (code) return `state:${code}`;
  const text = normalizeGstStateText(value);
  return text ? `text:${text}` : 'blank';
};

// Helper to append period filters to queries
const appendPeriodFilters = (
  query,
  params,
  returnPeriod,
  startDate,
  endDate,
  prefix = '',
  dateExprOverride = ''
) => {
  const col = prefix ? `${prefix}.return_period` : 'return_period';
  const dateExpr = dateExprOverride || `to_date(${col}, 'MMYYYY')`;
  let nextQuery = query;
  if (returnPeriod) {
    params.push(returnPeriod);
    nextQuery += ` AND ${col} = $${params.length}`;
  }
  if (startDate) {
    params.push(startDate);
    nextQuery += ` AND ${dateExpr} >= $${params.length}::date`;
  }
  if (endDate) {
    params.push(endDate);
    nextQuery += ` AND ${dateExpr} <= $${params.length}::date`;
  }
  return nextQuery;
};

const booksSalesNotIgnoredCondition = (alias = 'b') => `COALESCE(${alias}.is_ignored, false) = false`;

const booksSalesB2cCondition = (alias = 'b') => `(
  UPPER(COALESCE(${alias}.invoice_type, '')) LIKE 'B2C%'
  OR NULLIF(TRIM(COALESCE(${alias}.customer_gstin, '')), '') IS NULL
  OR UPPER(TRIM(COALESCE(${alias}.customer_gstin, ''))) IN ('NA', 'B2C', 'URP', 'UNREGISTERED')
)`;

const einvoiceBooksDocumentCondition = (alias = 'e') =>
  `COALESCE(NULLIF(UPPER(TRIM(${alias}.document_type)), ''), NULLIF(UPPER(TRIM(${alias}.invoice_type)), '')) IN ('B2B', 'CDNR')`;

// ============================================================
// GSTR-1 TO BOOKS TAGGING
// ============================================================

// Auto-tag GSTR-1 to Books Sales
router.post('/gstr1-books/auto-tag/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId, returnPeriod, start_date, end_date } = req.body;

    if (!await verifyAccess(clientId, req.user.id)) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    // Build queries
    let gstr1Query = `SELECT g.* FROM gstr1_data g
       LEFT JOIN gstr1_books_tags t ON g.id = t.gstr1_id
       WHERE g.client_id = $1 AND g.financial_year_id = $2
       AND t.id IS NULL`;
    const gstr1Params = [clientId, financialYearId];
    gstr1Query = appendPeriodFilters(
      gstr1Query,
      gstr1Params,
      returnPeriod,
      start_date,
      end_date,
      'g',
      `COALESCE(g.invoice_date, to_date(g.return_period, 'MMYYYY'))`
    );

    let booksQuery = `SELECT b.* FROM books_sales b
       LEFT JOIN gstr1_books_tags t ON b.id = t.books_sales_id
       WHERE b.client_id = $1 AND b.financial_year_id = $2
       AND t.id IS NULL
       AND ${booksSalesNotIgnoredCondition('b')}`;
    const booksParams = [clientId, financialYearId];
    booksQuery = appendPeriodFilters(
      booksQuery,
      booksParams,
      returnPeriod,
      start_date,
      end_date,
      'b',
      `COALESCE(b.book_date, b.invoice_date, to_date(b.return_period, 'MMYYYY'))`
    );

    const [gstr1, books] = await Promise.all([
      pool.query(gstr1Query, gstr1Params),
      pool.query(booksQuery, booksParams),
    ]);
    const gstr1ById = new Map(gstr1.rows.map((row) => [row.id, row]));
    const booksById = new Map(books.rows.map((row) => [row.id, row]));

    const exactMatches = [];
    const partialMatches = [];
    const usedGstr1 = new Set();
    const usedBooks = new Set();

    // First pass: exact normalized invoice match. GSTIN strengthens the tag when present,
    // but invoice-number parity should mirror reconciliation behavior.
    for (const g of gstr1.rows) {
      if (usedGstr1.has(g.id)) continue;
      
      for (const b of books.rows) {
        if (usedBooks.has(b.id)) continue;
        
        const invMatch = normalizeInvoiceNumber(g.invoice_number) === normalizeInvoiceNumber(b.invoice_number);
        const gstr1Gstin = normalizeGstin(g.receiver_gstin || g.party_gstin);
        const booksGstin = normalizeGstin(b.customer_gstin);
        const gstinMatch = Boolean(gstr1Gstin) && Boolean(booksGstin) && gstr1Gstin === booksGstin;
        
        if (invMatch) {
          exactMatches.push({
            gstr1_id: g.id,
            books_sales_id: b.id,
            match_type: 'exact',
            match_score: 100,
            match_fields: { invoice_number: true, gstin: gstinMatch }
          });
          usedGstr1.add(g.id);
          usedBooks.add(b.id);
          break;
        }
      }
    }

    // Second pass: 80%+ fuzzy matches
    for (const g of gstr1.rows) {
      if (usedGstr1.has(g.id)) continue;
      
      let bestMatch = null;
      let bestScore = 0;
      
      for (const b of books.rows) {
        if (usedBooks.has(b.id)) continue;
        
        const invSim = similarity(g.invoice_number, b.invoice_number);
        const gstinSim = similarity(g.receiver_gstin || g.party_gstin, b.customer_gstin);
        const amountDiff = Math.abs((g.taxable_value || 0) - (b.taxable_value || 0));
        const amountSim = g.taxable_value > 0 ? Math.max(0, 100 - (amountDiff / g.taxable_value * 100)) : 0;
        
        // Weighted score
        const score = (invSim * 0.5) + (gstinSim * 0.3) + (amountSim * 0.2);
        
        if (score >= 80 && score > bestScore) {
          bestScore = score;
          bestMatch = {
            gstr1_id: g.id,
            books_sales_id: b.id,
            match_type: 'partial',
            match_score: Math.round(score * 100) / 100,
            match_fields: { 
              invoice_number: invSim >= 80, 
              gstin: gstinSim >= 80, 
              amount: amountSim >= 90 
            }
          };
        }
      }
      
      if (bestMatch) {
        partialMatches.push(bestMatch);
        usedGstr1.add(g.id);
        usedBooks.add(bestMatch.books_sales_id);
      }
    }

    // Batch insert all matches for better performance
    const allMatches = [...exactMatches.map(m => ({ ...m, is_confirmed: true })), ...partialMatches.map(m => ({ ...m, is_confirmed: false }))];
    
    if (allMatches.length > 0) {
      // Build batch insert query
      const batchSize = 100;
      for (let i = 0; i < allMatches.length; i += batchSize) {
        const batch = allMatches.slice(i, i + batchSize);
        const values = batch.map((_, idx) => {
          const offset = idx * 10;
          return `($${offset + 1}, $${offset + 2}, $${offset + 3}, $${offset + 4}, $${offset + 5}, $${offset + 6}, $${offset + 7}, $${offset + 8}, $${offset + 9}, $${offset + 10})`;
        }).join(', ');
        
        const params = batch.flatMap(m => [
          clientId, financialYearId, m.gstr1_id, m.books_sales_id,
          m.match_type, m.match_score, JSON.stringify(m.match_fields), m.is_confirmed,
          gstr1ById.get(m.gstr1_id)?.fingerprint || null,
          booksById.get(m.books_sales_id)?.fingerprint || null
        ]);
        
        await pool.query(
          `INSERT INTO gstr1_books_tags 
           (client_id, financial_year_id, gstr1_id, books_sales_id, match_type, match_score, match_fields, is_confirmed, gstr1_fingerprint, books_fingerprint)
           VALUES ${values}
           ON CONFLICT (gstr1_id, books_sales_id) DO UPDATE SET
             gstr1_fingerprint = COALESCE(EXCLUDED.gstr1_fingerprint, gstr1_books_tags.gstr1_fingerprint),
             books_fingerprint = COALESCE(EXCLUDED.books_fingerprint, gstr1_books_tags.books_fingerprint)`,
          params
        );
      }
    }

    res.json({
      success: true,
      data: {
        exactMatches: exactMatches.length,
        partialMatches: partialMatches.length,
        totalProcessed: gstr1.rows.length,
        unmatched: gstr1.rows.length - exactMatches.length - partialMatches.length,
      }
    });
  } catch (error) {
    console.error('Auto-tag GSTR1-Books error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Get tagging summary for GSTR-1 to Books
router.get('/gstr1-books/summary/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId, returnPeriod, start_date, end_date } = req.query;

    if (!await verifyAccess(clientId, req.user.id)) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    // Build queries with period filters
    let gstr1Query = `SELECT COUNT(*) FROM gstr1_data WHERE client_id = $1 AND financial_year_id = $2`;
    const gstr1Params = [clientId, financialYearId];
    gstr1Query = appendPeriodFilters(
      gstr1Query,
      gstr1Params,
      returnPeriod,
      start_date,
      end_date,
      '',
      `COALESCE(invoice_date, to_date(return_period, 'MMYYYY'))`
    );
    const gstr1Count = await pool.query(gstr1Query, gstr1Params);

    let booksQuery = `SELECT COUNT(*) FROM books_sales WHERE client_id = $1 AND financial_year_id = $2`;
    const booksParams = [clientId, financialYearId];
    booksQuery = appendPeriodFilters(
      booksQuery,
      booksParams,
      returnPeriod,
      start_date,
      end_date,
      '',
      `COALESCE(book_date, invoice_date, to_date(return_period, 'MMYYYY'))`
    );
    const booksCount = await pool.query(booksQuery, booksParams);

    let taggedQuery = `
      SELECT 
         COUNT(*) FILTER (WHERE t.match_type = 'exact' AND t.is_confirmed) as exact_confirmed,
         COUNT(*) FILTER (WHERE t.match_type = 'partial' AND t.is_confirmed) as partial_confirmed,
         COUNT(*) FILTER (WHERE t.match_type = 'partial' AND NOT t.is_confirmed) as pending_confirmation,
         COUNT(*) FILTER (WHERE t.match_type = 'manual') as manual_tagged
       FROM gstr1_books_tags t
       JOIN gstr1_data g ON g.id = t.gstr1_id
       WHERE t.client_id = $1 AND t.financial_year_id = $2`;
    const taggedParams = [clientId, financialYearId];
    taggedQuery = appendPeriodFilters(
      taggedQuery,
      taggedParams,
      returnPeriod,
      start_date,
      end_date,
      'g',
      `COALESCE(g.invoice_date, to_date(g.return_period, 'MMYYYY'))`
    );
    const taggedCount = await pool.query(taggedQuery, taggedParams);

    const stats = taggedCount.rows[0];
    const totalTagged = parseInt(stats.exact_confirmed || 0) + parseInt(stats.partial_confirmed || 0) + parseInt(stats.manual_tagged || 0);

    res.json({
      success: true,
      data: {
        gstr1Total: parseInt(gstr1Count.rows[0].count),
        booksTotal: parseInt(booksCount.rows[0].count),
        exactConfirmed: parseInt(stats.exact_confirmed || 0),
        partialConfirmed: parseInt(stats.partial_confirmed || 0),
        pendingConfirmation: parseInt(stats.pending_confirmation || 0),
        manualTagged: parseInt(stats.manual_tagged || 0),
        totalTagged,
        unmatchedGstr1: parseInt(gstr1Count.rows[0].count) - totalTagged,
        unmatchedBooks: parseInt(booksCount.rows[0].count) - totalTagged,
      }
    });
  } catch (error) {
    console.error('Get tagging summary error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Get pending confirmations (80% matches)
router.get('/gstr1-books/pending/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;

    if (!await verifyAccess(clientId, req.user.id)) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    const result = await pool.query(
      `SELECT t.*, 
              g.invoice_number as gstr1_invoice, g.invoice_date as gstr1_date, 
              g.receiver_gstin as gstr1_gstin, g.receiver_name as gstr1_party,
              g.taxable_value as gstr1_taxable, g.igst as gstr1_igst, g.cgst as gstr1_cgst, g.sgst as gstr1_sgst,
              b.invoice_number as books_invoice, b.invoice_date as books_date,
              b.customer_gstin as books_gstin, b.customer_name as books_party,
              b.taxable_value as books_taxable, b.igst as books_igst, b.cgst as books_cgst, b.sgst as books_sgst
       FROM gstr1_books_tags t
       JOIN gstr1_data g ON t.gstr1_id = g.id
       JOIN books_sales b ON t.books_sales_id = b.id
       WHERE t.client_id = $1 AND t.financial_year_id = $2 AND NOT t.is_confirmed
       ORDER BY t.match_score DESC`,
      [clientId, financialYearId]
    );

    res.json({ success: true, data: { pendingTags: result.rows } });
  } catch (error) {
    console.error('Get pending tags error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Confirm or reject a tag
router.patch('/gstr1-books/:tagId/confirm', async (req, res) => {
  try {
    const { tagId } = req.params;
    const { confirm } = req.body;

    const tag = await pool.query('SELECT * FROM gstr1_books_tags WHERE id = $1', [tagId]);
    if (tag.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Tag not found.' });
    }

    if (!await verifyAccess(tag.rows[0].client_id, req.user.id)) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    if (confirm) {
      await pool.query(
        'UPDATE gstr1_books_tags SET is_confirmed = true WHERE id = $1',
        [tagId]
      );
    } else {
      // Delete the tag if rejected
      await pool.query('DELETE FROM gstr1_books_tags WHERE id = $1', [tagId]);
    }

    res.json({ success: true, message: confirm ? 'Tag confirmed.' : 'Tag removed.' });
  } catch (error) {
    console.error('Confirm tag error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Manual tag
router.post('/gstr1-books/manual', async (req, res) => {
  try {
    const { clientId, financialYearId, gstr1Id, booksSalesId, notes } = req.body;

    if (!await verifyAccess(clientId, req.user.id)) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    const pair = await pool.query(
      `SELECT
         g.fingerprint as gstr1_fingerprint,
         b.fingerprint as books_fingerprint
       FROM gstr1_data g
       JOIN books_sales b
         ON b.id = $4
        AND b.client_id = $1
        AND b.financial_year_id = $2
        AND ${booksSalesNotIgnoredCondition('b')}
       WHERE g.id = $3
         AND g.client_id = $1
         AND g.financial_year_id = $2`,
      [clientId, financialYearId, gstr1Id, booksSalesId]
    );

    if (pair.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Selected GSTR-1 or Books Sales record not found or is ignored.' });
    }

    await pool.query(
      `INSERT INTO gstr1_books_tags 
       (client_id, financial_year_id, gstr1_id, books_sales_id, match_type, match_score, is_confirmed, tagged_by, notes, gstr1_fingerprint, books_fingerprint)
       VALUES ($1, $2, $3, $4, 'manual', 100, true, $5, $6, $7, $8)
       ON CONFLICT (gstr1_id, books_sales_id) DO UPDATE SET
         match_type = 'manual',
         match_score = 100,
         is_confirmed = true,
         tagged_by = EXCLUDED.tagged_by,
         tagged_at = CURRENT_TIMESTAMP,
         notes = EXCLUDED.notes,
         gstr1_fingerprint = COALESCE(EXCLUDED.gstr1_fingerprint, gstr1_books_tags.gstr1_fingerprint),
         books_fingerprint = COALESCE(EXCLUDED.books_fingerprint, gstr1_books_tags.books_fingerprint)`,
      [
        clientId,
        financialYearId,
        gstr1Id,
        booksSalesId,
        req.user.id,
        notes || null,
        pair.rows[0].gstr1_fingerprint || null,
        pair.rows[0].books_fingerprint || null,
      ]
    );

    res.json({ success: true, message: 'Manual tag created.' });
  } catch (error) {
    console.error('Manual tag error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Ignore Books Sales B2C rows from GSTR-1 B2C tagging/reconciliation
router.post('/gstr1-books/books-sales/ignore', async (req, res) => {
  try {
    const { clientId, financialYearId, booksSalesIds, remarks } = req.body;
    const ids = Array.isArray(booksSalesIds)
      ? Array.from(new Set(booksSalesIds.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0)))
      : [];
    const cleanRemarks = String(remarks || '').trim();

    if (!clientId || !financialYearId) {
      return res.status(400).json({ success: false, message: 'Client and financial year are required.' });
    }
    if (ids.length === 0) {
      return res.status(400).json({ success: false, message: 'Select at least one Books Sales B2C row to ignore.' });
    }
    if (!cleanRemarks) {
      return res.status(400).json({ success: false, message: 'Remarks are required for ignoring Books Sales B2C rows.' });
    }

    if (!await verifyAccess(clientId, req.user.id)) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    const result = await pool.query(
      `UPDATE books_sales b
       SET is_ignored = true,
           ignore_reason = $4,
           ignored_by = $5,
           ignored_at = CURRENT_TIMESTAMP
       WHERE b.client_id = $1
         AND b.financial_year_id = $2
         AND b.id = ANY($3::int[])
         AND ${booksSalesB2cCondition('b')}
       RETURNING b.id, b.invoice_number`,
      [clientId, financialYearId, ids, cleanRemarks, req.user.id]
    );

    res.json({
      success: true,
      message: `Ignored ${result.rowCount} Books Sales B2C row(s).`,
      data: {
        ignoredCount: result.rowCount,
        records: result.rows,
      },
    });
  } catch (error) {
    console.error('Ignore Books Sales B2C error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Untag
router.delete('/gstr1-books/:tagId', async (req, res) => {
  try {
    const { tagId } = req.params;

    const tag = await pool.query('SELECT * FROM gstr1_books_tags WHERE id = $1', [tagId]);
    if (tag.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Tag not found.' });
    }

    if (!await verifyAccess(tag.rows[0].client_id, req.user.id)) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    await pool.query('DELETE FROM gstr1_books_tags WHERE id = $1', [tagId]);

    res.json({ success: true, message: 'Tag removed.' });
  } catch (error) {
    console.error('Untag error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Get untagged records for manual tagging
router.get('/gstr1-books/untagged/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId, source, returnPeriod, start_date, end_date } = req.query; // source: 'gstr1' or 'books'

    if (!await verifyAccess(clientId, req.user.id)) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    if (source === 'gstr1') {
      let query = `SELECT g.* FROM gstr1_data g
         LEFT JOIN gstr1_books_tags t ON g.id = t.gstr1_id
         WHERE g.client_id = $1 AND g.financial_year_id = $2 AND t.id IS NULL`;
      const params = [clientId, financialYearId];
      query = appendPeriodFilters(
        query,
        params,
        returnPeriod,
        start_date,
        end_date,
        'g',
        `COALESCE(g.invoice_date, to_date(g.return_period, 'MMYYYY'))`
      );
      query += ` ORDER BY g.invoice_date DESC`;
      const result = await pool.query(query, params);
      res.json({ success: true, data: { records: result.rows } });
    } else {
      let query = `SELECT b.* FROM books_sales b
         LEFT JOIN gstr1_books_tags t ON b.id = t.books_sales_id
         WHERE b.client_id = $1 AND b.financial_year_id = $2 AND t.id IS NULL
           AND ${booksSalesNotIgnoredCondition('b')}`;
      const params = [clientId, financialYearId];
      query = appendPeriodFilters(
        query,
        params,
        returnPeriod,
        start_date,
        end_date,
        'b',
        `COALESCE(b.book_date, b.invoice_date, to_date(b.return_period, 'MMYYYY'))`
      );
      query += ` ORDER BY b.invoice_date DESC`;
      const result = await pool.query(query, params);
      res.json({ success: true, data: { records: result.rows } });
    }
  } catch (error) {
    console.error('Get untagged error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Restore tags after data re-import using fingerprints
router.post('/gstr1-books/restore-tags/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.body;

    if (!await verifyAccess(clientId, req.user.id)) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    // Find orphaned tags (where the linked record no longer exists)
    // and try to restore them by matching fingerprints to new records
    const restoreResult = await pool.query(`
      WITH orphaned_tags AS (
        SELECT t.id, t.gstr1_fingerprint, t.books_fingerprint, t.match_type, t.match_score, t.match_fields, t.is_confirmed, t.notes
        FROM gstr1_books_tags t
        LEFT JOIN gstr1_data g ON t.gstr1_id = g.id
        LEFT JOIN books_sales b ON t.books_sales_id = b.id
        WHERE t.client_id = $1 AND t.financial_year_id = $2
        AND t.gstr1_fingerprint IS NOT NULL AND t.books_fingerprint IS NOT NULL
        AND (g.id IS NULL OR b.id IS NULL)
      ),
      new_matches AS (
        SELECT 
          o.id as old_tag_id,
          g.id as new_gstr1_id, 
          b.id as new_books_id,
          o.match_type, o.match_score, o.match_fields, o.is_confirmed, o.notes
        FROM orphaned_tags o
        JOIN gstr1_data g ON g.fingerprint = o.gstr1_fingerprint AND g.client_id = $1
        JOIN books_sales b ON b.fingerprint = o.books_fingerprint AND b.client_id = $1
        WHERE g.financial_year_id = $2 AND b.financial_year_id = $2
          AND ${booksSalesNotIgnoredCondition('b')}
      )
      UPDATE gstr1_books_tags t
      SET gstr1_id = nm.new_gstr1_id, books_sales_id = nm.new_books_id
      FROM new_matches nm
      WHERE t.id = nm.old_tag_id
      RETURNING t.id
    `, [clientId, financialYearId]);

    res.json({
      success: true,
      data: {
        restoredTags: restoreResult.rowCount,
      }
    });
  } catch (error) {
    console.error('Restore tags error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Get tagged records with optional match type filter
router.get('/gstr1-books/tagged/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId, matchType, returnPeriod, start_date, end_date } = req.query; // matchType: 'exact', 'partial', 'manual'

    if (!await verifyAccess(clientId, req.user.id)) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    let query = `SELECT
        t.id,
        t.gstr1_id,
        t.books_sales_id,
        t.match_type,
        t.match_score,
        t.match_fields,
        t.is_confirmed,
        g.invoice_number as gstr1_invoice,
        g.invoice_date as gstr1_date,
        g.receiver_gstin as gstr1_gstin,
        g.receiver_name as gstr1_party,
        g.taxable_value as gstr1_taxable,
        g.igst as gstr1_igst,
        g.cgst as gstr1_cgst,
        g.sgst as gstr1_sgst,
        b.invoice_number as books_invoice,
        b.invoice_date as books_date,
        b.customer_gstin as books_gstin,
        b.customer_name as books_party,
        b.taxable_value as books_taxable,
        b.igst as books_igst,
        b.cgst as books_cgst,
        b.sgst as books_sgst
       FROM gstr1_books_tags t
       JOIN gstr1_data g ON t.gstr1_id = g.id
       JOIN books_sales b ON t.books_sales_id = b.id
       WHERE t.client_id = $1 AND t.financial_year_id = $2
       AND t.is_confirmed = true`;
    const params = [clientId, financialYearId];
    
    query = appendPeriodFilters(
      query,
      params,
      returnPeriod,
      start_date,
      end_date,
      'g',
      `COALESCE(g.invoice_date, to_date(g.return_period, 'MMYYYY'))`
    );
    
    if (matchType) {
      params.push(matchType);
      query += ` AND t.match_type = $${params.length}`;
    }
    query += ` ORDER BY g.invoice_date DESC`;

    const result = await pool.query(query, params);

    res.json({ success: true, data: { records: result.rows } });
  } catch (error) {
    console.error('Get tagged error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Get all transactions with tagging status
router.get('/gstr1-books/all/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId, returnPeriod, start_date, end_date } = req.query;

    if (!financialYearId) {
      return res.status(400).json({ success: false, message: 'Financial year is required.' });
    }

    if (!await verifyAccess(clientId, req.user.id)) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    // Build period condition for both parts of the UNION
    let periodCondition = '';
    let booksPeriodCondition = '';
    const periodParams = [];
    let idx = 2; // $1=clientId, $2=financialYearId

    // Validate date inputs if provided
    const parseIsoDate = (d) => {
      if (!d) return null;
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d);
      return m ? d : null;
    };
    const startDateSafe = parseIsoDate(start_date);
    const endDateSafe = parseIsoDate(end_date);

    if ((start_date && !startDateSafe) || (end_date && !endDateSafe)) {
      return res.status(400).json({ success: false, message: 'Invalid date format. Use YYYY-MM-DD.' });
    }

    if (startDateSafe && endDateSafe) {
      // Use invoice dates when a date range is provided
      periodCondition = ` AND g.invoice_date::date BETWEEN to_date($${++idx}, 'YYYY-MM-DD') AND to_date($${++idx}, 'YYYY-MM-DD')`;
      periodParams.push(startDateSafe, endDateSafe);

      // books_sales uses book_date (not book_voucher_date which is only in books_purchases)
      booksPeriodCondition = ` AND COALESCE(b.book_date, b.invoice_date)::date BETWEEN to_date($${idx - 1}, 'YYYY-MM-DD') AND to_date($${idx}, 'YYYY-MM-DD')`;
    } else {
      // Fallback to return_period filters
      if (returnPeriod) {
        periodCondition = ` AND g.return_period = $${++idx}`;
        periodParams.push(returnPeriod);
      }
      if (start_date) {
        periodCondition += ` AND to_date(g.return_period, 'MMYYYY') >= to_date($${++idx}, 'MMYYYY')`;
        periodParams.push(start_date);
      }
      if (end_date) {
        periodCondition += ` AND to_date(g.return_period, 'MMYYYY') <= to_date($${++idx}, 'MMYYYY')`;
        periodParams.push(end_date);
      }
      booksPeriodCondition = periodCondition.replace(/g\./g, 'b.');
    }

    // Get all GSTR-1 records + Books-only records (missing in GSTR-1)
    const result = await pool.query(
      `SELECT * FROM (
        SELECT 
          g.id::text as id,
          g.id as gstr1_id,
          b.id as books_id,
          t.id as tag_id,
          COALESCE(t.match_type, 'untagged') as match_type,
          t.match_score,
          t.is_confirmed,
          g.invoice_number as gstr1_invoice,
          g.invoice_date as gstr1_date,
          g.receiver_gstin as gstr1_gstin,
          g.receiver_name as gstr1_party,
          g.taxable_value as gstr1_taxable,
          g.igst as gstr1_igst,
          g.cgst as gstr1_cgst,
          g.sgst as gstr1_sgst,
          g.cess as gstr1_cess,
          g.return_period,
          b.invoice_number as books_invoice,
          b.invoice_date as books_date,
          b.customer_gstin as books_gstin,
          b.customer_name as books_party,
          b.taxable_value as books_taxable,
          b.igst as books_igst,
          b.cgst as books_cgst,
          b.sgst as books_sgst,
          b.cess as books_cess,
          CASE 
            WHEN t.is_confirmed = true THEN 'Tagged'
            WHEN t.is_confirmed = false THEN 'Pending'
            ELSE 'Untagged'
          END as status,
          'gstr1' as source
        FROM gstr1_data g
        LEFT JOIN gstr1_books_tags t ON g.id = t.gstr1_id
        LEFT JOIN books_sales b ON t.books_sales_id = b.id
        WHERE g.client_id = $1 AND g.financial_year_id = $2${periodCondition}
        
        UNION ALL
        
        SELECT 
          ('B-' || b.id)::text as id,
          NULL as gstr1_id,
          b.id as books_id,
          NULL as tag_id,
          'untagged' as match_type,
          NULL as match_score,
          NULL as is_confirmed,
          NULL as gstr1_invoice,
          NULL as gstr1_date,
          NULL as gstr1_gstin,
          NULL as gstr1_party,
          NULL as gstr1_taxable,
          NULL as gstr1_igst,
          NULL as gstr1_cgst,
          NULL as gstr1_sgst,
          NULL as gstr1_cess,
          b.return_period,
          b.invoice_number as books_invoice,
          b.invoice_date as books_date,
          b.customer_gstin as books_gstin,
          b.customer_name as books_party,
          b.taxable_value as books_taxable,
          b.igst as books_igst,
          b.cgst as books_cgst,
          b.sgst as books_sgst,
          b.cess as books_cess,
          'Untagged' as status,
          'books' as source
        FROM books_sales b
        LEFT JOIN gstr1_books_tags t ON b.id = t.books_sales_id
        WHERE b.client_id = $1 AND b.financial_year_id = $2 AND t.id IS NULL
          AND ${booksSalesNotIgnoredCondition('b')}${booksPeriodCondition}
      ) x
      ORDER BY COALESCE(gstr1_date, books_date) DESC NULLS LAST`,
      [clientId, financialYearId, ...periodParams]
    );

    res.json({ success: true, data: { records: result.rows } });
  } catch (error) {
    console.error('Get all transactions error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// ============================================================
// E-INVOICE TO BOOKS TAGGING
// ============================================================

// Auto-tag E-Invoice to Books Sales
router.post('/einvoice-books/auto-tag/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId, returnPeriod, start_date, end_date, gstin_id, gstinId } = req.body;
    const selectedGstinId = Number.parseInt(String(gstin_id || gstinId || ''), 10) || null;

    if (!await verifyAccess(clientId, req.user.id)) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    // Get untagged E-Invoice records
    let einvoiceQuery = `SELECT e.* FROM e_invoice_data e
       LEFT JOIN einvoice_books_tags t ON e.id = t.einvoice_id
       WHERE e.client_id = $1 AND e.financial_year_id = $2
       AND t.id IS NULL
       AND ${einvoiceBooksDocumentCondition('e')}`;
    const einvoiceParams = [clientId, financialYearId];
    if (selectedGstinId) {
      einvoiceParams.push(selectedGstinId);
      einvoiceQuery += ` AND e.gstin_id = $${einvoiceParams.length}`;
    }
    einvoiceQuery = appendPeriodFilters(
      einvoiceQuery,
      einvoiceParams,
      returnPeriod,
      start_date,
      end_date,
      'e',
      `COALESCE(e.invoice_date, to_date(e.return_period, 'MMYYYY'))`
    );
    const einvoice = await pool.query(einvoiceQuery, einvoiceParams);

    // Get untagged Books Sales records
    let booksQuery = `SELECT b.* FROM books_sales b
       LEFT JOIN einvoice_books_tags t ON b.id = t.books_sales_id
       WHERE b.client_id = $1 AND b.financial_year_id = $2
       AND t.id IS NULL
       AND ${booksSalesNotIgnoredCondition('b')}
       AND NOT ${booksSalesB2cCondition('b')}`;
    const booksParams = [clientId, financialYearId];
    if (selectedGstinId) {
      booksParams.push(selectedGstinId);
      booksQuery += ` AND b.gstin_id = $${booksParams.length}`;
    }
    booksQuery = appendPeriodFilters(
      booksQuery,
      booksParams,
      returnPeriod,
      start_date,
      end_date,
      'b',
      `COALESCE(b.book_date, b.invoice_date, to_date(b.return_period, 'MMYYYY'))`
    );
    const books = await pool.query(booksQuery, booksParams);

    const exactMatches = [];
    const partialMatches = [];
    const usedEinvoice = new Set();
    const usedBooks = new Set();

    // First pass: exact normalized invoice match to mirror reconciliation behavior.
    for (const e of einvoice.rows) {
      if (usedEinvoice.has(e.id)) continue;

      for (const b of books.rows) {
        if (usedBooks.has(b.id)) continue;

        const invMatch = normalizeInvoiceNumber(e.invoice_number) === normalizeInvoiceNumber(b.invoice_number);
        const einvoiceGstin = normalizeGstin(e.receiver_gstin);
        const booksGstin = normalizeGstin(b.customer_gstin);
        const gstinMatch = Boolean(einvoiceGstin) && Boolean(booksGstin) && einvoiceGstin === booksGstin;

        if (invMatch && gstinMatch) {
          exactMatches.push({
            einvoice_id: e.id,
            books_sales_id: b.id,
            match_type: 'exact',
            match_score: 100,
            match_fields: { invoice_number: true, gstin: gstinMatch }
          });
          usedEinvoice.add(e.id);
          usedBooks.add(b.id);
          break;
        }
      }
    }

    // Second pass: 80%+ fuzzy matches
    for (const e of einvoice.rows) {
      if (usedEinvoice.has(e.id)) continue;

      let bestMatch = null;
      let bestScore = 0;

      for (const b of books.rows) {
        if (usedBooks.has(b.id)) continue;

        const invSim = similarity(e.invoice_number, b.invoice_number);
        const gstinSim = similarity(e.receiver_gstin, b.customer_gstin);
        const amountDiff = Math.abs((e.taxable_value || 0) - (b.taxable_value || 0));
        const amountSim = e.taxable_value > 0 ? Math.max(0, 100 - (amountDiff / e.taxable_value * 100)) : 0;

        const score = (invSim * 0.5) + (gstinSim * 0.3) + (amountSim * 0.2);

        if (gstinSim === 100 && score >= 80 && score > bestScore) {
          bestScore = score;
          bestMatch = {
            einvoice_id: e.id,
            books_sales_id: b.id,
            match_type: 'partial',
            match_score: Math.round(score * 100) / 100,
            match_fields: {
              invoice_number: invSim >= 80,
              gstin: gstinSim >= 80,
              amount: amountSim >= 90
            }
          };
        }
      }

      if (bestMatch) {
        partialMatches.push(bestMatch);
        usedEinvoice.add(e.id);
        usedBooks.add(bestMatch.books_sales_id);
      }
    }

    const hasFingerprints = await pool.query(`
      SELECT EXISTS(
        SELECT 1 FROM information_schema.columns 
        WHERE table_name = 'e_invoice_data' AND column_name = 'fingerprint'
      ) as has_fingerprint
    `);
    const useFingerprints = hasFingerprints.rows[0]?.has_fingerprint;

    for (const match of exactMatches) {
      if (useFingerprints) {
        await pool.query(
          `INSERT INTO einvoice_books_tags 
           (client_id, financial_year_id, einvoice_id, books_sales_id, match_type, match_score, match_fields, is_confirmed, tagged_by, einvoice_fingerprint, books_fingerprint)
           SELECT $1, $2, $3, $4, $5, $6, $7, true, $8, e.fingerprint, b.fingerprint
           FROM e_invoice_data e, books_sales b
           WHERE e.id = $3 AND b.id = $4
           ON CONFLICT (einvoice_id, books_sales_id) DO NOTHING`,
          [clientId, financialYearId, match.einvoice_id, match.books_sales_id, match.match_type, match.match_score, JSON.stringify(match.match_fields), req.user.id]
        );
      } else {
        await pool.query(
          `INSERT INTO einvoice_books_tags 
           (client_id, financial_year_id, einvoice_id, books_sales_id, match_type, match_score, match_fields, is_confirmed, tagged_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, true, $8)
           ON CONFLICT (einvoice_id, books_sales_id) DO NOTHING`,
          [clientId, financialYearId, match.einvoice_id, match.books_sales_id, match.match_type, match.match_score, JSON.stringify(match.match_fields), req.user.id]
        );
      }
    }

    for (const match of partialMatches) {
      if (useFingerprints) {
        await pool.query(
          `INSERT INTO einvoice_books_tags 
           (client_id, financial_year_id, einvoice_id, books_sales_id, match_type, match_score, match_fields, is_confirmed, tagged_by, einvoice_fingerprint, books_fingerprint)
           SELECT $1, $2, $3, $4, $5, $6, $7, false, $8, e.fingerprint, b.fingerprint
           FROM e_invoice_data e, books_sales b
           WHERE e.id = $3 AND b.id = $4
           ON CONFLICT (einvoice_id, books_sales_id) DO NOTHING`,
          [clientId, financialYearId, match.einvoice_id, match.books_sales_id, match.match_type, match.match_score, JSON.stringify(match.match_fields), req.user.id]
        );
      } else {
        await pool.query(
          `INSERT INTO einvoice_books_tags 
           (client_id, financial_year_id, einvoice_id, books_sales_id, match_type, match_score, match_fields, is_confirmed, tagged_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, false, $8)
           ON CONFLICT (einvoice_id, books_sales_id) DO NOTHING`,
          [clientId, financialYearId, match.einvoice_id, match.books_sales_id, match.match_type, match.match_score, JSON.stringify(match.match_fields), req.user.id]
        );
      }
    }

    res.json({
      success: true,
      data: {
        exactMatches: exactMatches.length,
        partialMatches: partialMatches.length,
        totalProcessed: einvoice.rows.length,
        unmatched: einvoice.rows.length - exactMatches.length - partialMatches.length,
      }
    });
  } catch (error) {
    console.error('Auto-tag E-Invoice-Books error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Get tagging summary for E-Invoice to Books
router.get('/einvoice-books/summary/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId, returnPeriod, start_date, end_date } = req.query;

    if (!await verifyAccess(clientId, req.user.id)) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    let einvoiceQuery = `SELECT COUNT(*) FROM e_invoice_data e
      WHERE e.client_id = $1 AND e.financial_year_id = $2
        AND ${einvoiceBooksDocumentCondition('e')}`;
    const einvoiceParams = [clientId, financialYearId];
    einvoiceQuery = appendPeriodFilters(
      einvoiceQuery,
      einvoiceParams,
      returnPeriod,
      start_date,
      end_date,
      'e',
      `COALESCE(e.invoice_date, to_date(e.return_period, 'MMYYYY'))`
    );
    const einvoiceCount = await pool.query(einvoiceQuery, einvoiceParams);

    let booksQuery = `SELECT COUNT(*) FROM books_sales b
      WHERE b.client_id = $1 AND b.financial_year_id = $2
        AND ${booksSalesNotIgnoredCondition('b')}
        AND NOT ${booksSalesB2cCondition('b')}`;
    const booksParams = [clientId, financialYearId];
    booksQuery = appendPeriodFilters(
      booksQuery,
      booksParams,
      returnPeriod,
      start_date,
      end_date,
      'b',
      `COALESCE(b.book_date, b.invoice_date, to_date(b.return_period, 'MMYYYY'))`
    );
    const booksCount = await pool.query(booksQuery, booksParams);

    let taggedQuery = `
      SELECT 
         COUNT(*) FILTER (WHERE t.match_type = 'exact' AND t.is_confirmed) as exact_confirmed,
         COUNT(*) FILTER (WHERE t.match_type = 'partial' AND t.is_confirmed) as partial_confirmed,
         COUNT(*) FILTER (WHERE t.match_type = 'partial' AND NOT t.is_confirmed) as pending_confirmation,
         COUNT(*) FILTER (WHERE t.match_type = 'manual') as manual_tagged
       FROM einvoice_books_tags t
       JOIN e_invoice_data e ON e.id = t.einvoice_id
       JOIN books_sales b ON b.id = t.books_sales_id
       WHERE t.client_id = $1 AND t.financial_year_id = $2`;
    const taggedParams = [clientId, financialYearId];
    taggedQuery = appendPeriodFilters(
      taggedQuery,
      taggedParams,
      returnPeriod,
      start_date,
      end_date,
      'e',
      `COALESCE(e.invoice_date, to_date(e.return_period, 'MMYYYY'))`
    );
    taggedQuery = appendPeriodFilters(
      taggedQuery,
      taggedParams,
      returnPeriod,
      start_date,
      end_date,
      'b',
      `COALESCE(b.book_date, b.invoice_date, to_date(b.return_period, 'MMYYYY'))`
    );
    taggedQuery += ` AND ${einvoiceBooksDocumentCondition('e')} AND ${booksSalesNotIgnoredCondition('b')} AND NOT ${booksSalesB2cCondition('b')}`;
    const taggedCount = await pool.query(taggedQuery, taggedParams);

    const stats = taggedCount.rows[0];
    const totalTagged = parseInt(stats.exact_confirmed || 0) + parseInt(stats.partial_confirmed || 0) + parseInt(stats.manual_tagged || 0);

    res.json({
      success: true,
      data: {
        einvoiceTotal: parseInt(einvoiceCount.rows[0].count),
        booksTotal: parseInt(booksCount.rows[0].count),
        exactConfirmed: parseInt(stats.exact_confirmed || 0),
        partialConfirmed: parseInt(stats.partial_confirmed || 0),
        pendingConfirmation: parseInt(stats.pending_confirmation || 0),
        manualTagged: parseInt(stats.manual_tagged || 0),
        totalTagged,
        unmatchedEinvoice: parseInt(einvoiceCount.rows[0].count) - totalTagged,
        unmatchedBooks: parseInt(booksCount.rows[0].count) - totalTagged,
      }
    });
  } catch (error) {
    console.error('Get e-invoice tagging summary error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Get pending confirmations for E-Invoice
router.get('/einvoice-books/pending/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;

    if (!await verifyAccess(clientId, req.user.id)) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    const result = await pool.query(
      `SELECT t.*, 
              e.invoice_number as einvoice_invoice, e.invoice_date as einvoice_date, 
              e.receiver_gstin as einvoice_gstin, e.receiver_name as einvoice_party,
              e.taxable_value as einvoice_taxable, e.igst as einvoice_igst, e.cgst as einvoice_cgst, e.sgst as einvoice_sgst,
              e.einvoice_status, e.irn,
              b.invoice_number as books_invoice, b.invoice_date as books_date,
              b.customer_gstin as books_gstin, b.customer_name as books_party,
              b.taxable_value as books_taxable, b.igst as books_igst, b.cgst as books_cgst, b.sgst as books_sgst
       FROM einvoice_books_tags t
       JOIN e_invoice_data e ON t.einvoice_id = e.id
       JOIN books_sales b ON t.books_sales_id = b.id
       WHERE t.client_id = $1 AND t.financial_year_id = $2 AND NOT t.is_confirmed
       ORDER BY t.match_score DESC`,
      [clientId, financialYearId]
    );

    res.json({ success: true, data: { pendingTags: result.rows } });
  } catch (error) {
    console.error('Get e-invoice pending tags error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Confirm or reject a tag
router.patch('/einvoice-books/:tagId/confirm', async (req, res) => {
  try {
    const { tagId } = req.params;
    const { confirm } = req.body;

    const tag = await pool.query('SELECT * FROM einvoice_books_tags WHERE id = $1', [tagId]);
    if (tag.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Tag not found.' });
    }

    if (!await verifyAccess(tag.rows[0].client_id, req.user.id)) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    if (confirm) {
      await pool.query(
        'UPDATE einvoice_books_tags SET is_confirmed = true WHERE id = $1',
        [tagId]
      );
    } else {
      await pool.query('DELETE FROM einvoice_books_tags WHERE id = $1', [tagId]);
    }

    res.json({ success: true, message: confirm ? 'Tag confirmed.' : 'Tag removed.' });
  } catch (error) {
    console.error('Confirm e-invoice tag error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Manual tag
router.post('/einvoice-books/manual', async (req, res) => {
  try {
    const { clientId, financialYearId, einvoiceId, booksSalesId, notes, gstinId, gstin_id } = req.body;
    const selectedGstinId = Number.parseInt(String(gstin_id || gstinId || ''), 10) || null;

    if (!await verifyAccess(clientId, req.user.id)) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    let pairQuery = `SELECT e.id as einvoice_id, b.id as books_sales_id
       FROM e_invoice_data e
       JOIN books_sales b
         ON b.id = $4
        AND b.client_id = $1
        AND b.financial_year_id = $2
        AND ${booksSalesNotIgnoredCondition('b')}
        AND NOT ${booksSalesB2cCondition('b')}
       WHERE e.id = $3
         AND e.client_id = $1
         AND e.financial_year_id = $2
         AND ${einvoiceBooksDocumentCondition('e')}`;
    const pairParams = [clientId, financialYearId, einvoiceId, booksSalesId];
    if (selectedGstinId) {
      pairParams.push(selectedGstinId);
      pairQuery += ` AND e.gstin_id = $${pairParams.length} AND b.gstin_id = $${pairParams.length}`;
    }
    const pair = await pool.query(pairQuery, pairParams);
    if (pair.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Selected E-Invoice or Books Sales record not found, outside GSTIN scope, ignored, or not E-Invoice applicable.' });
    }

    const existingDifferent = await pool.query(
      `SELECT id
       FROM einvoice_books_tags
       WHERE client_id = $1
         AND financial_year_id = $2
         AND is_confirmed = true
         AND (einvoice_id = $3 OR books_sales_id = $4)
         AND NOT (einvoice_id = $3 AND books_sales_id = $4)
       LIMIT 1`,
      [clientId, financialYearId, einvoiceId, booksSalesId]
    );
    if (existingDifferent.rows.length > 0) {
      return res.status(400).json({ success: false, message: 'E-Invoice tagging supports one-to-one links only. One selected record is already tagged.' });
    }

    await pool.query(
      `INSERT INTO einvoice_books_tags 
       (client_id, financial_year_id, einvoice_id, books_sales_id, match_type, match_score, is_confirmed, tagged_by, notes)
       VALUES ($1, $2, $3, $4, 'manual', 100, true, $5, $6)
       ON CONFLICT (einvoice_id, books_sales_id) DO UPDATE SET is_confirmed = true, notes = $6`,
      [clientId, financialYearId, einvoiceId, booksSalesId, req.user.id, notes]
    );

    res.json({ success: true, message: 'Manual tag created.' });
  } catch (error) {
    console.error('Manual e-invoice tag error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Untag
router.delete('/einvoice-books/:tagId', async (req, res) => {
  try {
    const { tagId } = req.params;

    const tag = await pool.query('SELECT * FROM einvoice_books_tags WHERE id = $1', [tagId]);
    if (tag.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Tag not found.' });
    }

    if (!await verifyAccess(tag.rows[0].client_id, req.user.id)) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    await pool.query('DELETE FROM einvoice_books_tags WHERE id = $1', [tagId]);

    res.json({ success: true, message: 'Tag removed.' });
  } catch (error) {
    console.error('Untag e-invoice error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Get untagged records for manual tagging
router.get('/einvoice-books/untagged/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId, source, returnPeriod, start_date, end_date } = req.query;

    if (!await verifyAccess(clientId, req.user.id)) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    if (source === 'einvoice') {
      let query = `SELECT e.* FROM e_invoice_data e
         LEFT JOIN einvoice_books_tags t ON e.id = t.einvoice_id
         WHERE e.client_id = $1 AND e.financial_year_id = $2
           AND t.id IS NULL
           AND ${einvoiceBooksDocumentCondition('e')}`;
      const params = [clientId, financialYearId];
      query = appendPeriodFilters(
        query,
        params,
        returnPeriod,
        start_date,
        end_date,
        'e',
        `COALESCE(e.invoice_date, to_date(e.return_period, 'MMYYYY'))`
      );
      query += ` ORDER BY e.invoice_date DESC`;
      const result = await pool.query(query, params);
      res.json({ success: true, data: { records: result.rows } });
    } else {
      let query = `SELECT b.* FROM books_sales b
         LEFT JOIN einvoice_books_tags t ON b.id = t.books_sales_id
         WHERE b.client_id = $1 AND b.financial_year_id = $2
           AND t.id IS NULL
           AND ${booksSalesNotIgnoredCondition('b')}
           AND NOT ${booksSalesB2cCondition('b')}`;
      const params = [clientId, financialYearId];
      query = appendPeriodFilters(
        query,
        params,
        returnPeriod,
        start_date,
        end_date,
        'b',
        `COALESCE(b.book_date, b.invoice_date, to_date(b.return_period, 'MMYYYY'))`
      );
      query += ` ORDER BY b.invoice_date DESC`;
      const result = await pool.query(query, params);
      res.json({ success: true, data: { records: result.rows } });
    }
  } catch (error) {
    console.error('Get e-invoice untagged error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Get tagged records with optional match type filter
router.get('/einvoice-books/tagged/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId, matchType, returnPeriod, start_date, end_date } = req.query;

    if (!await verifyAccess(clientId, req.user.id)) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    let query = `SELECT
        t.id,
        t.einvoice_id,
        t.books_sales_id,
        t.match_type,
        t.match_score,
        t.match_fields,
        t.is_confirmed,
        e.invoice_number as einvoice_invoice,
        e.invoice_date as einvoice_date,
        e.receiver_gstin as einvoice_gstin,
        e.receiver_name as einvoice_party,
        e.taxable_value as einvoice_taxable,
        e.igst as einvoice_igst,
        e.cgst as einvoice_cgst,
        e.sgst as einvoice_sgst,
        e.cess as einvoice_cess,
        b.invoice_number as books_invoice,
        b.invoice_date as books_date,
        b.customer_gstin as books_gstin,
        b.customer_name as books_party,
        b.taxable_value as books_taxable,
        b.igst as books_igst,
        b.cgst as books_cgst,
        b.sgst as books_sgst,
        b.cess as books_cess
       FROM einvoice_books_tags t
       JOIN e_invoice_data e ON t.einvoice_id = e.id
       JOIN books_sales b ON t.books_sales_id = b.id
       WHERE t.client_id = $1 AND t.financial_year_id = $2
       AND t.is_confirmed = true`;
    const params = [clientId, financialYearId];

    query = appendPeriodFilters(
      query,
      params,
      returnPeriod,
      start_date,
      end_date,
      'e',
      `COALESCE(e.invoice_date, to_date(e.return_period, 'MMYYYY'))`
    );

    if (matchType) {
      params.push(matchType);
      query += ` AND t.match_type = $${params.length}`;
    }
    query += ` ORDER BY e.invoice_date DESC`;

    const result = await pool.query(query, params);
    res.json({ success: true, data: { records: result.rows } });
  } catch (error) {
    console.error('Get e-invoice tagged error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// ============================================================
// GSTR-2B TO PURCHASES TAGGING (Similar structure)
// ============================================================

// Auto-tag GSTR-2B to Books Purchases
router.post('/gstr2b-purchases/auto-tag/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId, returnPeriod, start_date, end_date } = req.body;

    if (!await verifyAccess(clientId, req.user.id)) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    // Get untagged GSTR-2B records
    let gstr2bQuery = `SELECT g.* FROM gstr2b_data g
       LEFT JOIN gstr2b_purchases_tags t ON g.id = t.gstr2b_id
       WHERE g.client_id = $1 AND g.financial_year_id = $2
       AND t.id IS NULL`;
    const gstr2bParams = [clientId, financialYearId];
    gstr2bQuery = appendPeriodFilters(
      gstr2bQuery,
      gstr2bParams,
      returnPeriod,
      start_date,
      end_date,
      'g',
      `COALESCE(g.invoice_date, to_date(g.return_period, 'MMYYYY'))`
    );
    const gstr2b = await pool.query(gstr2bQuery, gstr2bParams);

    // Get untagged Books Purchases records
    let booksQuery = `SELECT b.* FROM books_purchases b
       LEFT JOIN gstr2b_purchases_tags t ON b.id = t.books_purchases_id
       WHERE b.client_id = $1 AND b.financial_year_id = $2
       AND t.id IS NULL`;
    const booksParams = [clientId, financialYearId];
    booksQuery = appendPeriodFilters(
      booksQuery,
      booksParams,
      returnPeriod,
      start_date,
      end_date,
      'b',
      `COALESCE(b.book_voucher_date, b.invoice_date, to_date(b.return_period, 'MMYYYY'))`
    );
    const books = await pool.query(booksQuery, booksParams);

    const exactMatches = [];
    const partialMatches = [];
    const usedGstr2b = new Set();
    const usedBooks = new Set();

    // First pass: 100% exact matches
    for (const g of gstr2b.rows) {
      if (usedGstr2b.has(g.id)) continue;
      
      for (const b of books.rows) {
        if (usedBooks.has(b.id)) continue;
        
        const invMatch = g.invoice_number?.toUpperCase().trim() === b.invoice_number?.toUpperCase().trim();
        const gstinMatch = g.supplier_gstin?.toUpperCase() === b.supplier_gstin?.toUpperCase();
        
        if (invMatch && gstinMatch) {
          exactMatches.push({
            gstr2b_id: g.id,
            books_purchases_id: b.id,
            match_type: 'exact',
            match_score: 100,
            match_fields: { invoice_number: true, gstin: true }
          });
          usedGstr2b.add(g.id);
          usedBooks.add(b.id);
          break;
        }
      }
    }

    // Second pass: 80%+ fuzzy matches
    for (const g of gstr2b.rows) {
      if (usedGstr2b.has(g.id)) continue;
      
      let bestMatch = null;
      let bestScore = 0;
      
      for (const b of books.rows) {
        if (usedBooks.has(b.id)) continue;
        
        const invSim = similarity(g.invoice_number, b.invoice_number);
        const gstinSim = similarity(g.supplier_gstin, b.supplier_gstin);
        const amountDiff = Math.abs((g.taxable_value || 0) - (b.taxable_value || 0));
        const amountSim = g.taxable_value > 0 ? Math.max(0, 100 - (amountDiff / g.taxable_value * 100)) : 0;
        
        const score = (invSim * 0.5) + (gstinSim * 0.3) + (amountSim * 0.2);
        
        if (score >= 80 && score > bestScore) {
          bestScore = score;
          bestMatch = {
            gstr2b_id: g.id,
            books_purchases_id: b.id,
            match_type: 'partial',
            match_score: Math.round(score * 100) / 100,
            match_fields: { 
              invoice_number: invSim >= 80, 
              gstin: gstinSim >= 80, 
              amount: amountSim >= 90 
            }
          };
        }
      }
      
      if (bestMatch) {
        partialMatches.push(bestMatch);
        usedGstr2b.add(g.id);
        usedBooks.add(bestMatch.books_purchases_id);
      }
    }

    // Check if fingerprint columns exist
    const hasFingerprints = await pool.query(`
      SELECT EXISTS(
        SELECT 1 FROM information_schema.columns 
        WHERE table_name = 'gstr2b_data' AND column_name = 'fingerprint'
      ) as has_fingerprint
    `);
    const useFingerprints = hasFingerprints.rows[0]?.has_fingerprint;

    // Insert matches with optional fingerprints
    for (const match of exactMatches) {
      if (useFingerprints) {
        await pool.query(
          `INSERT INTO gstr2b_purchases_tags 
           (client_id, financial_year_id, gstr2b_id, books_purchases_id, match_type, match_score, match_fields, is_confirmed, tagged_by, gstr2b_fingerprint, books_fingerprint)
           SELECT $1, $2, $3, $4, $5, $6, $7, true, $8, g.fingerprint, b.fingerprint
           FROM gstr2b_data g, books_purchases b
           WHERE g.id = $3 AND b.id = $4
           ON CONFLICT (gstr2b_id, books_purchases_id) DO NOTHING`,
          [clientId, financialYearId, match.gstr2b_id, match.books_purchases_id, match.match_type, match.match_score, JSON.stringify(match.match_fields), req.user.id]
        );
      } else {
        await pool.query(
          `INSERT INTO gstr2b_purchases_tags 
           (client_id, financial_year_id, gstr2b_id, books_purchases_id, match_type, match_score, match_fields, is_confirmed, tagged_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, true, $8)
           ON CONFLICT (gstr2b_id, books_purchases_id) DO NOTHING`,
          [clientId, financialYearId, match.gstr2b_id, match.books_purchases_id, match.match_type, match.match_score, JSON.stringify(match.match_fields), req.user.id]
        );
      }
    }

    for (const match of partialMatches) {
      if (useFingerprints) {
        await pool.query(
          `INSERT INTO gstr2b_purchases_tags 
           (client_id, financial_year_id, gstr2b_id, books_purchases_id, match_type, match_score, match_fields, is_confirmed, tagged_by, gstr2b_fingerprint, books_fingerprint)
           SELECT $1, $2, $3, $4, $5, $6, $7, false, $8, g.fingerprint, b.fingerprint
           FROM gstr2b_data g, books_purchases b
           WHERE g.id = $3 AND b.id = $4
           ON CONFLICT (gstr2b_id, books_purchases_id) DO NOTHING`,
          [clientId, financialYearId, match.gstr2b_id, match.books_purchases_id, match.match_type, match.match_score, JSON.stringify(match.match_fields), req.user.id]
        );
      } else {
        await pool.query(
          `INSERT INTO gstr2b_purchases_tags 
           (client_id, financial_year_id, gstr2b_id, books_purchases_id, match_type, match_score, match_fields, is_confirmed, tagged_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, false, $8)
           ON CONFLICT (gstr2b_id, books_purchases_id) DO NOTHING`,
          [clientId, financialYearId, match.gstr2b_id, match.books_purchases_id, match.match_type, match.match_score, JSON.stringify(match.match_fields), req.user.id]
        );
      }
    }

    res.json({
      success: true,
      data: {
        exactMatches: exactMatches.length,
        partialMatches: partialMatches.length,
        totalProcessed: gstr2b.rows.length,
        unmatched: gstr2b.rows.length - exactMatches.length - partialMatches.length,
      }
    });
  } catch (error) {
    console.error('Auto-tag GSTR2B-Purchases error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Get tagging summary for GSTR-2B to Purchases
router.get('/gstr2b-purchases/summary/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId, returnPeriod, start_date, end_date } = req.query;

    if (!await verifyAccess(clientId, req.user.id)) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    // Build queries with period filters
    let gstr2bQuery = `SELECT COUNT(*) FROM gstr2b_data WHERE client_id = $1 AND financial_year_id = $2`;
    const gstr2bParams = [clientId, financialYearId];
    gstr2bQuery = appendPeriodFilters(
      gstr2bQuery,
      gstr2bParams,
      returnPeriod,
      start_date,
      end_date,
      '',
      `COALESCE(invoice_date, to_date(return_period, 'MMYYYY'))`
    );
    const gstr2bCount = await pool.query(gstr2bQuery, gstr2bParams);

    let booksQuery = `SELECT COUNT(*) FROM books_purchases WHERE client_id = $1 AND financial_year_id = $2`;
    const booksParams = [clientId, financialYearId];
    booksQuery = appendPeriodFilters(
      booksQuery,
      booksParams,
      returnPeriod,
      start_date,
      end_date,
      '',
      `COALESCE(book_voucher_date, invoice_date, to_date(return_period, 'MMYYYY'))`
    );
    const booksCount = await pool.query(booksQuery, booksParams);

    let taggedQuery = `
      SELECT 
         COUNT(*) FILTER (WHERE t.match_type = 'exact' AND t.is_confirmed) as exact_confirmed,
         COUNT(*) FILTER (WHERE t.match_type = 'partial' AND t.is_confirmed) as partial_confirmed,
         COUNT(*) FILTER (WHERE t.match_type = 'partial' AND NOT t.is_confirmed) as pending_confirmation,
         COUNT(*) FILTER (WHERE t.match_type = 'manual') as manual_tagged
       FROM gstr2b_purchases_tags t
       JOIN gstr2b_data g ON g.id = t.gstr2b_id
       WHERE t.client_id = $1 AND t.financial_year_id = $2`;
    const taggedParams = [clientId, financialYearId];
    taggedQuery = appendPeriodFilters(
      taggedQuery,
      taggedParams,
      returnPeriod,
      start_date,
      end_date,
      'g',
      `COALESCE(g.invoice_date, to_date(g.return_period, 'MMYYYY'))`
    );
    const taggedCount = await pool.query(taggedQuery, taggedParams);

    const stats = taggedCount.rows[0];
    const totalTagged = parseInt(stats.exact_confirmed || 0) + parseInt(stats.partial_confirmed || 0) + parseInt(stats.manual_tagged || 0);

    res.json({
      success: true,
      data: {
        gstr2bTotal: parseInt(gstr2bCount.rows[0].count),
        booksTotal: parseInt(booksCount.rows[0].count),
        exactConfirmed: parseInt(stats.exact_confirmed || 0),
        partialConfirmed: parseInt(stats.partial_confirmed || 0),
        pendingConfirmation: parseInt(stats.pending_confirmation || 0),
        manualTagged: parseInt(stats.manual_tagged || 0),
        totalTagged,
        unmatchedGstr2b: parseInt(gstr2bCount.rows[0].count) - totalTagged,
        unmatchedBooks: parseInt(booksCount.rows[0].count) - totalTagged,
      }
    });
  } catch (error) {
    console.error('Get tagging summary error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Get pending confirmations for GSTR-2B
router.get('/gstr2b-purchases/pending/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;

    if (!await verifyAccess(clientId, req.user.id)) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    const result = await pool.query(
      `SELECT t.*, 
              g.invoice_number as gstr2b_invoice, g.invoice_date as gstr2b_date, 
              g.supplier_gstin as gstr2b_gstin, g.supplier_name as gstr2b_party,
              g.taxable_value as gstr2b_taxable, g.igst as gstr2b_igst, g.cgst as gstr2b_cgst, g.sgst as gstr2b_sgst,
              b.invoice_number as books_invoice, b.invoice_date as books_date,
              b.supplier_gstin as books_gstin, b.supplier_name as books_party,
              b.taxable_value as books_taxable, b.igst as books_igst, b.cgst as books_cgst, b.sgst as books_sgst
       FROM gstr2b_purchases_tags t
       JOIN gstr2b_data g ON t.gstr2b_id = g.id
       JOIN books_purchases b ON t.books_purchases_id = b.id
       WHERE t.client_id = $1 AND t.financial_year_id = $2 AND NOT t.is_confirmed
       ORDER BY t.match_score DESC`,
      [clientId, financialYearId]
    );

    res.json({ success: true, data: { pendingTags: result.rows } });
  } catch (error) {
    console.error('Get pending tags error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Confirm/reject, manual tag, untag for GSTR-2B (similar to GSTR-1)
router.patch('/gstr2b-purchases/:tagId/confirm', async (req, res) => {
  try {
    const { tagId } = req.params;
    const { confirm } = req.body;

    const tag = await pool.query('SELECT * FROM gstr2b_purchases_tags WHERE id = $1', [tagId]);
    if (tag.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Tag not found.' });
    }

    if (!await verifyAccess(tag.rows[0].client_id, req.user.id)) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    if (confirm) {
      await pool.query('UPDATE gstr2b_purchases_tags SET is_confirmed = true WHERE id = $1', [tagId]);
    } else {
      await pool.query('DELETE FROM gstr2b_purchases_tags WHERE id = $1', [tagId]);
    }

    res.json({ success: true, message: confirm ? 'Tag confirmed.' : 'Tag removed.' });
  } catch (error) {
    console.error('Confirm tag error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

router.post('/gstr2b-purchases/manual', async (req, res) => {
  try {
    const { clientId, financialYearId, gstr2bId, booksPurchasesId, notes } = req.body;

    if (!await verifyAccess(clientId, req.user.id)) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    await pool.query(
      `INSERT INTO gstr2b_purchases_tags 
       (client_id, financial_year_id, gstr2b_id, books_purchases_id, match_type, match_score, is_confirmed, tagged_by, notes)
       VALUES ($1, $2, $3, $4, 'manual', 100, true, $5, $6)
       ON CONFLICT (gstr2b_id, books_purchases_id) DO UPDATE SET is_confirmed = true, notes = $6`,
      [clientId, financialYearId, gstr2bId, booksPurchasesId, req.user.id, notes]
    );

    res.json({ success: true, message: 'Manual tag created.' });
  } catch (error) {
    console.error('Manual tag error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

router.delete('/gstr2b-purchases/:tagId', async (req, res) => {
  try {
    const { tagId } = req.params;

    const tag = await pool.query('SELECT * FROM gstr2b_purchases_tags WHERE id = $1', [tagId]);
    if (tag.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Tag not found.' });
    }

    if (!await verifyAccess(tag.rows[0].client_id, req.user.id)) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    await pool.query('DELETE FROM gstr2b_purchases_tags WHERE id = $1', [tagId]);
    res.json({ success: true, message: 'Tag removed.' });
  } catch (error) {
    console.error('Untag error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

router.get('/gstr2b-purchases/untagged/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId, source, returnPeriod, start_date, end_date } = req.query;

    if (!await verifyAccess(clientId, req.user.id)) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    if (source === 'gstr2b') {
      let query = `SELECT g.* FROM gstr2b_data g
         LEFT JOIN gstr2b_purchases_tags t ON g.id = t.gstr2b_id
         WHERE g.client_id = $1 AND g.financial_year_id = $2 AND t.id IS NULL`;
      const params = [clientId, financialYearId];
      query = appendPeriodFilters(
        query,
        params,
        returnPeriod,
        start_date,
        end_date,
        'g',
        `COALESCE(g.invoice_date, to_date(g.return_period, 'MMYYYY'))`
      );
      query += ` ORDER BY g.invoice_date DESC`;
      const result = await pool.query(query, params);
      res.json({ success: true, data: { records: result.rows } });
    } else {
      let query = `SELECT b.* FROM books_purchases b
         LEFT JOIN gstr2b_purchases_tags t ON b.id = t.books_purchases_id
         WHERE b.client_id = $1 AND b.financial_year_id = $2 AND t.id IS NULL`;
      const params = [clientId, financialYearId];
      query = appendPeriodFilters(
        query,
        params,
        returnPeriod,
        start_date,
        end_date,
        'b',
        `COALESCE(b.book_voucher_date, b.invoice_date, to_date(b.return_period, 'MMYYYY'))`
      );
      query += ` ORDER BY b.invoice_date DESC`;
      const result = await pool.query(query, params);
      res.json({ success: true, data: { records: result.rows } });
    }
  } catch (error) {
    console.error('Get untagged error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Restore tags after data re-import using fingerprints
router.post('/gstr2b-purchases/restore-tags/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.body;

    if (!await verifyAccess(clientId, req.user.id)) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    // Find orphaned tags and restore them by matching fingerprints
    const restoreResult = await pool.query(`
      WITH orphaned_tags AS (
        SELECT t.id, t.gstr2b_fingerprint, t.books_fingerprint, t.match_type, t.match_score, t.match_fields, t.is_confirmed, t.notes
        FROM gstr2b_purchases_tags t
        LEFT JOIN gstr2b_data g ON t.gstr2b_id = g.id
        LEFT JOIN books_purchases b ON t.books_purchases_id = b.id
        WHERE t.client_id = $1 AND t.financial_year_id = $2
        AND t.gstr2b_fingerprint IS NOT NULL AND t.books_fingerprint IS NOT NULL
        AND (g.id IS NULL OR b.id IS NULL)
      ),
      new_matches AS (
        SELECT 
          o.id as old_tag_id,
          g.id as new_gstr2b_id, 
          b.id as new_books_id,
          o.match_type, o.match_score, o.match_fields, o.is_confirmed, o.notes
        FROM orphaned_tags o
        JOIN gstr2b_data g ON g.fingerprint = o.gstr2b_fingerprint AND g.client_id = $1
        JOIN books_purchases b ON b.fingerprint = o.books_fingerprint AND b.client_id = $1
        WHERE g.financial_year_id = $2 AND b.financial_year_id = $2
      )
      UPDATE gstr2b_purchases_tags t
      SET gstr2b_id = nm.new_gstr2b_id, books_purchases_id = nm.new_books_id
      FROM new_matches nm
      WHERE t.id = nm.old_tag_id
      RETURNING t.id
    `, [clientId, financialYearId]);

    res.json({
      success: true,
      data: {
        restoredTags: restoreResult.rowCount,
      }
    });
  } catch (error) {
    console.error('Restore tags error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Get tagged records with optional match type filter
router.get('/gstr2b-purchases/tagged/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId, matchType, returnPeriod, start_date, end_date } = req.query;

    if (!await verifyAccess(clientId, req.user.id)) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    let query = `SELECT 
        t.id,
        t.gstr2b_id,
        t.books_purchases_id,
        t.match_type,
        t.match_score,
        t.match_fields,
        t.is_confirmed,
        g.invoice_number as gstr2b_invoice,
        g.invoice_date as gstr2b_date,
        g.supplier_gstin as gstr2b_gstin,
        g.supplier_name as gstr2b_party,
        g.taxable_value as gstr2b_taxable,
        g.igst as gstr2b_igst,
        g.cgst as gstr2b_cgst,
        g.sgst as gstr2b_sgst,
        b.invoice_number as books_invoice,
        b.invoice_date as books_date,
        b.supplier_gstin as books_gstin,
        b.supplier_name as books_party,
        b.taxable_value as books_taxable,
        b.igst as books_igst,
        b.cgst as books_cgst,
        b.sgst as books_sgst
       FROM gstr2b_purchases_tags t
       JOIN gstr2b_data g ON t.gstr2b_id = g.id
       JOIN books_purchases b ON t.books_purchases_id = b.id
       WHERE t.client_id = $1 AND t.financial_year_id = $2
       AND t.is_confirmed = true`;
    const params = [clientId, financialYearId];
    
    query = appendPeriodFilters(
      query,
      params,
      returnPeriod,
      start_date,
      end_date,
      'g',
      `COALESCE(g.invoice_date, to_date(g.return_period, 'MMYYYY'))`
    );
    
    if (matchType) {
      params.push(matchType);
      query += ` AND t.match_type = $${params.length}`;
    }
    query += ` ORDER BY g.invoice_date DESC`;

    const result = await pool.query(query, params);

    res.json({ success: true, data: { records: result.rows } });
  } catch (error) {
    console.error('Get tagged error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Get all transactions with tagging status
router.get('/gstr2b-purchases/all/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId, returnPeriod, start_date, end_date } = req.query;

    if (!financialYearId) {
      return res.status(400).json({ success: false, message: 'Financial year is required.' });
    }

    if (!await verifyAccess(clientId, req.user.id)) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    // Build period condition for both parts of the UNION
    let periodCondition = '';
    const periodParams = [];
    let paramOffset = 2; // $1 = clientId, $2 = financialYearId

    if (returnPeriod) {
      paramOffset++;
      periodCondition = ` AND g.return_period = $${paramOffset}`;
      periodParams.push(returnPeriod);
    }
    if (start_date) {
      paramOffset++;
      periodCondition += ` AND to_date(g.return_period, 'MMYYYY') >= to_date($${paramOffset}, 'MMYYYY')`;
      periodParams.push(start_date);
    }
    if (end_date) {
      paramOffset++;
      periodCondition += ` AND to_date(g.return_period, 'MMYYYY') <= to_date($${paramOffset}, 'MMYYYY')`;
      periodParams.push(end_date);
    }

    // Build books period condition (reusing same param positions if possible)
    let booksPeriodCondition = periodCondition.replace(/g\./g, 'b.');

    const result = await pool.query(
      `SELECT * FROM (
        SELECT 
          g.id::text as id,
          g.id as gstr2b_id,
          b.id as books_id,
          t.id as tag_id,
          COALESCE(t.match_type, 'untagged') as match_type,
          t.match_score,
          t.is_confirmed,
          g.invoice_number as gstr2b_invoice,
          g.invoice_date as gstr2b_date,
          g.supplier_gstin as gstr2b_gstin,
          g.supplier_name as gstr2b_party,
          g.taxable_value as gstr2b_taxable,
          g.igst as gstr2b_igst,
          g.cgst as gstr2b_cgst,
          g.sgst as gstr2b_sgst,
          g.cess as gstr2b_cess,
          g.return_period,
          b.invoice_number as books_invoice,
          b.invoice_date as books_date,
          b.supplier_gstin as books_gstin,
          b.supplier_name as books_party,
          b.taxable_value as books_taxable,
          b.igst as books_igst,
          b.cgst as books_cgst,
          b.sgst as books_sgst,
          b.cess as books_cess,
          CASE 
            WHEN t.is_confirmed = true THEN 'Tagged'
            WHEN t.is_confirmed = false THEN 'Pending'
            ELSE 'Untagged'
          END as status,
          'gstr2b' as source
        FROM gstr2b_data g
        LEFT JOIN gstr2b_purchases_tags t ON g.id = t.gstr2b_id
        LEFT JOIN books_purchases b ON t.books_purchases_id = b.id
        WHERE g.client_id = $1 AND g.financial_year_id = $2${periodCondition}

        UNION ALL

        SELECT 
          ('B-' || b.id)::text as id,
          NULL as gstr2b_id,
          b.id as books_id,
          NULL as tag_id,
          'untagged' as match_type,
          NULL as match_score,
          NULL as is_confirmed,
          NULL as gstr2b_invoice,
          NULL as gstr2b_date,
          NULL as gstr2b_gstin,
          NULL as gstr2b_party,
          NULL as gstr2b_taxable,
          NULL as gstr2b_igst,
          NULL as gstr2b_cgst,
          NULL as gstr2b_sgst,
          NULL as gstr2b_cess,
          b.return_period,
          b.invoice_number as books_invoice,
          b.invoice_date as books_date,
          b.supplier_gstin as books_gstin,
          b.supplier_name as books_party,
          b.taxable_value as books_taxable,
          b.igst as books_igst,
          b.cgst as books_cgst,
          b.sgst as books_sgst,
          b.cess as books_cess,
          'Untagged' as status,
          'books' as source
        FROM books_purchases b
        LEFT JOIN gstr2b_purchases_tags t ON b.id = t.books_purchases_id
        WHERE b.client_id = $1 AND b.financial_year_id = $2 AND t.id IS NULL${booksPeriodCondition}
      ) x
      ORDER BY COALESCE(gstr2b_date, books_date) DESC NULLS LAST`,
      [clientId, financialYearId, ...periodParams]
    );

    res.json({ success: true, data: { records: result.rows } });
  } catch (error) {
    console.error('Get all transactions error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// ============================================================
// B2C RECONCILIATION (GSTR-1 B2C vs Books B2C Sales)
// ============================================================

// Get B2C reconciliation summary
// B2CS: Aggregated by POS and Rate - compare totals
// B2CL: Individual invoices - can be matched
router.get('/b2c/summary/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId, returnPeriod, start_date, end_date } = req.query;

    if (!await verifyAccess(clientId, req.user.id)) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    // Get GSTR-1 B2CS totals (aggregated by POS and rate)
    const b2csParams = [clientId, financialYearId];
    let b2csQuery = `SELECT
        place_of_supply as pos,
        rate,
        return_period,
        SUM(taxable_value) as taxable_value,
        SUM(igst) as igst,
        SUM(cgst) as cgst,
        SUM(sgst) as sgst,
        SUM(cess) as cess
      FROM gstr1_data 
      WHERE client_id = $1 AND financial_year_id = $2 AND invoice_type = 'B2CS'`;
    b2csQuery = appendPeriodFilters(
      b2csQuery,
      b2csParams,
      returnPeriod,
      start_date,
      end_date,
      'e',
      `COALESCE(e.invoice_date, to_date(e.return_period, 'MMYYYY'))`
    );
    b2csQuery += `
      GROUP BY place_of_supply, rate, return_period
      ORDER BY return_period, place_of_supply, rate`;
    const b2csGstr = await pool.query(b2csQuery, b2csParams);

    // Get GSTR-1 B2CL (individual invoices)
    const b2clParams = [clientId, financialYearId];
    let b2clQuery = `SELECT * FROM gstr1_data
      WHERE client_id = $1 AND financial_year_id = $2 AND invoice_type = 'B2CL'`;
    b2clQuery = appendPeriodFilters(
      b2clQuery,
      b2clParams,
      returnPeriod,
      start_date,
      end_date,
      '',
      `COALESCE(invoice_date, to_date(return_period, 'MMYYYY'))`
    );
    b2clQuery += ` ORDER BY invoice_date DESC`;
    const b2clGstr = await pool.query(b2clQuery, b2clParams);

    // Get Books B2C sales (where GSTIN is empty or B2C flag)
    // Assuming B2C transactions have no GSTIN or customer_gstin is empty/NA
    const b2cBooksParams = [clientId, financialYearId];
    let b2cBooksQuery = `SELECT
        place_of_supply as pos,
        rate,
        return_period,
        SUM(taxable_value) as taxable_value,
        SUM(igst) as igst,
        SUM(cgst) as cgst,
        SUM(sgst) as sgst,
        SUM(cess) as cess,
        COUNT(*) as invoice_count
      FROM books_sales 
      WHERE client_id = $1 AND financial_year_id = $2 
        AND (customer_gstin IS NULL OR customer_gstin = '' OR customer_gstin = 'NA' OR customer_gstin = 'B2C')
        AND COALESCE(is_ignored, false) = false`;
    b2cBooksQuery = appendPeriodFilters(
      b2cBooksQuery,
      b2cBooksParams,
      returnPeriod,
      start_date,
      end_date,
      'b',
      `COALESCE(b.book_date, b.invoice_date, to_date(b.return_period, 'MMYYYY'))`
    );
    b2cBooksQuery += `
      GROUP BY place_of_supply, rate, return_period
      ORDER BY return_period, place_of_supply, rate`;
    const b2cBooks = await pool.query(b2cBooksQuery, b2cBooksParams);

    // Calculate totals
    const gstrB2csTotal = b2csGstr.rows.reduce((acc, r) => ({
      taxable: acc.taxable + parseFloat(r.taxable_value || 0),
      tax: acc.tax + parseFloat(r.igst || 0) + parseFloat(r.cgst || 0) + parseFloat(r.sgst || 0),
    }), { taxable: 0, tax: 0 });

    const gstrB2clTotal = b2clGstr.rows.reduce((acc, r) => ({
      taxable: acc.taxable + parseFloat(r.taxable_value || 0),
      tax: acc.tax + parseFloat(r.igst || 0) + parseFloat(r.cgst || 0) + parseFloat(r.sgst || 0),
    }), { taxable: 0, tax: 0 });

    const booksTotal = b2cBooks.rows.reduce((acc, r) => ({
      taxable: acc.taxable + parseFloat(r.taxable_value || 0),
      tax: acc.tax + parseFloat(r.igst || 0) + parseFloat(r.cgst || 0) + parseFloat(r.sgst || 0),
      invoices: acc.invoices + parseInt(r.invoice_count || 0),
    }), { taxable: 0, tax: 0, invoices: 0 });

    res.json({
      success: true,
      data: {
        b2cs: {
          gstr1: b2csGstr.rows,
          gstr1Total: gstrB2csTotal,
        },
        b2cl: {
          gstr1: b2clGstr.rows,
          gstr1Total: gstrB2clTotal,
        },
        books: {
          aggregated: b2cBooks.rows,
          total: booksTotal,
        },
        variance: {
          taxable: (gstrB2csTotal.taxable + gstrB2clTotal.taxable) - booksTotal.taxable,
          tax: (gstrB2csTotal.tax + gstrB2clTotal.tax) - booksTotal.tax,
        }
      }
    });
  } catch (error) {
    console.error('B2C summary error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Get detailed B2C comparison by POS
router.get('/b2c/detailed/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId, returnPeriod, start_date, end_date } = req.query;

    if (!await verifyAccess(clientId, req.user.id)) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    // Get GSTR-1 B2CS by POS
    const gstrByPosParams = [clientId, financialYearId];
    let gstrByPosQuery = `SELECT
        g.place_of_supply as pos,
        SUM(g.taxable_value) as gstr1_taxable,
        SUM(g.igst) as gstr1_igst,
        SUM(g.cgst) as gstr1_cgst,
        SUM(g.sgst) as gstr1_sgst,
        SUM(g.cess) as gstr1_cess,
        COUNT(*) as invoice_count
      FROM gstr1_data g
      LEFT JOIN gstr1_books_tags t
        ON t.gstr1_id = g.id
       AND t.client_id = g.client_id
       AND t.financial_year_id = g.financial_year_id
       AND t.is_confirmed = true
      WHERE g.client_id = $1 AND g.financial_year_id = $2
        AND g.invoice_type IN ('B2CS', 'B2CL')
        AND t.id IS NULL`;
    gstrByPosQuery = appendPeriodFilters(
      gstrByPosQuery,
      gstrByPosParams,
      returnPeriod,
      start_date,
      end_date,
      'g',
      `COALESCE(g.invoice_date, to_date(g.return_period, 'MMYYYY'))`
    );
    gstrByPosQuery += ` GROUP BY g.place_of_supply`;
    const gstrByPos = await pool.query(gstrByPosQuery, gstrByPosParams);

    // Get Books B2C by POS
    const booksByPosParams = [clientId, financialYearId];
    let booksByPosQuery = `SELECT
        b.place_of_supply as pos,
        SUM(b.taxable_value) as books_taxable,
        SUM(b.igst) as books_igst,
        SUM(b.cgst) as books_cgst,
        SUM(b.sgst) as books_sgst,
        SUM(b.cess) as books_cess,
        COUNT(*) as invoice_count
      FROM books_sales b
      LEFT JOIN gstr1_books_tags t
        ON t.books_sales_id = b.id
       AND t.client_id = b.client_id
       AND t.financial_year_id = b.financial_year_id
       AND t.is_confirmed = true
      WHERE b.client_id = $1 AND b.financial_year_id = $2
        AND (
          UPPER(COALESCE(b.invoice_type, '')) LIKE 'B2C%'
          OR NULLIF(TRIM(COALESCE(b.customer_gstin, '')), '') IS NULL
          OR UPPER(TRIM(COALESCE(b.customer_gstin, ''))) IN ('NA', 'B2C', 'URP', 'UNREGISTERED')
        )
        AND ${booksSalesNotIgnoredCondition('b')}
        AND t.id IS NULL`;
    booksByPosQuery = appendPeriodFilters(
      booksByPosQuery,
      booksByPosParams,
      returnPeriod,
      start_date,
      end_date,
      'b',
      `COALESCE(b.book_date, b.invoice_date, to_date(b.return_period, 'MMYYYY'))`
    );
    booksByPosQuery += ` GROUP BY b.place_of_supply`;
    const booksByPos = await pool.query(booksByPosQuery, booksByPosParams);

    const gstrTransactionParams = [clientId, financialYearId];
    let gstrTransactionQuery = `SELECT
        g.id,
        g.invoice_type,
        g.return_period,
        g.invoice_number,
        g.invoice_date,
        g.receiver_name,
        g.receiver_gstin,
        g.place_of_supply,
        g.taxable_value,
        g.igst,
        g.cgst,
        g.sgst,
        g.cess,
        g.invoice_value,
        g.rate
      FROM gstr1_data g
      LEFT JOIN gstr1_books_tags t
        ON t.gstr1_id = g.id
       AND t.client_id = g.client_id
       AND t.financial_year_id = g.financial_year_id
       AND t.is_confirmed = true
      WHERE g.client_id = $1 AND g.financial_year_id = $2
        AND g.invoice_type IN ('B2CS', 'B2CL')
        AND t.id IS NULL`;
    gstrTransactionQuery = appendPeriodFilters(
      gstrTransactionQuery,
      gstrTransactionParams,
      returnPeriod,
      start_date,
      end_date,
      'g',
      `COALESCE(g.invoice_date, to_date(g.return_period, 'MMYYYY'))`
    );
    gstrTransactionQuery += ` ORDER BY g.invoice_date DESC NULLS LAST, g.id DESC`;
    const gstrTransactions = await pool.query(gstrTransactionQuery, gstrTransactionParams);

    const booksTransactionParams = [clientId, financialYearId];
    let booksTransactionQuery = `SELECT
        b.id,
        b.invoice_type,
        b.return_period,
        b.invoice_number,
        b.invoice_date,
        b.book_date,
        b.customer_name,
        b.customer_gstin,
        b.place_of_supply,
        b.taxable_value,
        b.igst,
        b.cgst,
        b.sgst,
        b.cess,
        b.invoice_value,
        b.rate
      FROM books_sales b
      LEFT JOIN gstr1_books_tags t
        ON t.books_sales_id = b.id
       AND t.client_id = b.client_id
       AND t.financial_year_id = b.financial_year_id
       AND t.is_confirmed = true
      WHERE b.client_id = $1 AND b.financial_year_id = $2
        AND (
          UPPER(COALESCE(b.invoice_type, '')) LIKE 'B2C%'
          OR NULLIF(TRIM(COALESCE(b.customer_gstin, '')), '') IS NULL
          OR UPPER(TRIM(COALESCE(b.customer_gstin, ''))) IN ('NA', 'B2C', 'URP', 'UNREGISTERED')
        )
        AND ${booksSalesNotIgnoredCondition('b')}
        AND t.id IS NULL`;
    booksTransactionQuery = appendPeriodFilters(
      booksTransactionQuery,
      booksTransactionParams,
      returnPeriod,
      start_date,
      end_date,
      'b',
      `COALESCE(b.book_date, b.invoice_date, to_date(b.return_period, 'MMYYYY'))`
    );
    booksTransactionQuery += ` ORDER BY COALESCE(b.book_date, b.invoice_date) DESC NULLS LAST, b.id DESC`;
    const booksTransactions = await pool.query(booksTransactionQuery, booksTransactionParams);

    // Merge data by POS
    const posMap = new Map();
    const toAmount = (value) => {
      const parsed = parseFloat(value || 0);
      return Number.isFinite(parsed) ? parsed : 0;
    };
    const toCount = (value) => {
      const parsed = parseInt(value || 0, 10);
      return Number.isFinite(parsed) ? parsed : 0;
    };
    const getPosBucket = (rawPos) => {
      const key = gstPlaceOfSupplyKey(rawPos);
      if (!posMap.has(key)) {
        posMap.set(key, {
          pos: rawPos || '',
          pos_label: formatGstPlaceOfSupply(rawPos),
          gstr1_taxable: 0,
          gstr1_igst: 0,
          gstr1_cgst: 0,
          gstr1_sgst: 0,
          gstr1_cess: 0,
          gstr1_count: 0,
          books_taxable: 0,
          books_igst: 0,
          books_cgst: 0,
          books_sgst: 0,
          books_cess: 0,
          books_count: 0,
          gstr1_transactions: [],
          books_transactions: [],
        });
      }
      const bucket = posMap.get(key);
      const label = formatGstPlaceOfSupply(rawPos);
      if (!bucket.pos_label && label) bucket.pos_label = label;
      return bucket;
    };
    
    gstrByPos.rows.forEach(r => {
      const existing = getPosBucket(r.pos);
      existing.gstr1_taxable += toAmount(r.gstr1_taxable);
      existing.gstr1_igst += toAmount(r.gstr1_igst);
      existing.gstr1_cgst += toAmount(r.gstr1_cgst);
      existing.gstr1_sgst += toAmount(r.gstr1_sgst);
      existing.gstr1_cess += toAmount(r.gstr1_cess);
      existing.gstr1_count += toCount(r.invoice_count);
    });

    booksByPos.rows.forEach(r => {
      const existing = getPosBucket(r.pos);
      existing.books_taxable += toAmount(r.books_taxable);
      existing.books_igst += toAmount(r.books_igst);
      existing.books_cgst += toAmount(r.books_cgst);
      existing.books_sgst += toAmount(r.books_sgst);
      existing.books_cess += toAmount(r.books_cess);
      existing.books_count += toCount(r.invoice_count);
    });

    gstrTransactions.rows.forEach(r => {
      const existing = getPosBucket(r.place_of_supply);
      existing.gstr1_transactions.push({
        ...r,
        match_by: formatGstPlaceOfSupply(r.place_of_supply),
      });
    });

    booksTransactions.rows.forEach(r => {
      const existing = getPosBucket(r.place_of_supply);
      existing.books_transactions.push({
        ...r,
        match_by: formatGstPlaceOfSupply(r.place_of_supply),
      });
    });

    // Calculate differences
    const records = Array.from(posMap.values()).map(r => ({
      ...r,
      diff_taxable: r.gstr1_taxable - r.books_taxable,
      diff_igst: r.gstr1_igst - r.books_igst,
      diff_cgst: r.gstr1_cgst - r.books_cgst,
      diff_sgst: r.gstr1_sgst - r.books_sgst,
      diff_cess: r.gstr1_cess - r.books_cess,
      diff_total: (r.gstr1_taxable + r.gstr1_igst + r.gstr1_cgst + r.gstr1_sgst + r.gstr1_cess)
                - (r.books_taxable + r.books_igst + r.books_cgst + r.books_sgst + r.books_cess),
      status: Math.abs(r.gstr1_taxable - r.books_taxable) < 1 ? 'matched' : 'variance',
    })).sort((left, right) => (left.pos_label || left.pos || '').localeCompare(right.pos_label || right.pos || ''));

    res.json({ success: true, data: { records } });
  } catch (error) {
    console.error('B2C detailed error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Get confirmed B2C tags grouped by place of supply
router.get('/b2c/tagged/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId, returnPeriod, start_date, end_date } = req.query;

    if (!financialYearId) {
      return res.status(400).json({ success: false, message: 'Financial year is required.' });
    }

    if (!await verifyAccess(clientId, req.user.id)) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    const params = [clientId, financialYearId];
    let query = `SELECT
        t.id as tag_id,
        t.match_type,
        t.match_score,
        t.match_fields,
        t.tagged_at,
        t.notes,
        g.id as gstr1_id,
        g.invoice_type as gstr1_invoice_type,
        g.return_period as gstr1_return_period,
        g.invoice_number as gstr1_invoice_number,
        g.invoice_date as gstr1_invoice_date,
        g.receiver_name as gstr1_receiver_name,
        g.receiver_gstin as gstr1_receiver_gstin,
        g.place_of_supply as gstr1_place_of_supply,
        g.taxable_value as gstr1_taxable_value,
        g.igst as gstr1_igst,
        g.cgst as gstr1_cgst,
        g.sgst as gstr1_sgst,
        g.cess as gstr1_cess,
        g.invoice_value as gstr1_invoice_value,
        g.rate as gstr1_rate,
        b.id as books_sales_id,
        b.invoice_type as books_invoice_type,
        b.return_period as books_return_period,
        b.invoice_number as books_invoice_number,
        b.invoice_date as books_invoice_date,
        b.book_date as books_book_date,
        b.customer_name as books_customer_name,
        b.customer_gstin as books_customer_gstin,
        b.place_of_supply as books_place_of_supply,
        b.taxable_value as books_taxable_value,
        b.igst as books_igst,
        b.cgst as books_cgst,
        b.sgst as books_sgst,
        b.cess as books_cess,
        b.invoice_value as books_invoice_value,
        b.rate as books_rate
      FROM gstr1_books_tags t
      JOIN gstr1_data g ON t.gstr1_id = g.id
      JOIN books_sales b ON t.books_sales_id = b.id
      WHERE t.client_id = $1
        AND t.financial_year_id = $2
        AND t.is_confirmed = true
        AND (
          g.invoice_type IN ('B2CS', 'B2CL')
          OR UPPER(COALESCE(b.invoice_type, '')) LIKE 'B2C%'
          OR NULLIF(TRIM(COALESCE(b.customer_gstin, '')), '') IS NULL
          OR UPPER(TRIM(COALESCE(b.customer_gstin, ''))) IN ('NA', 'B2C', 'URP', 'UNREGISTERED')
        )`;
    query = appendPeriodFilters(
      query,
      params,
      returnPeriod,
      start_date,
      end_date,
      'g',
      `COALESCE(g.invoice_date, to_date(g.return_period, 'MMYYYY'))`
    );
    query += ` ORDER BY COALESCE(g.invoice_date, b.book_date, b.invoice_date) DESC NULLS LAST, t.id DESC`;

    const result = await pool.query(query, params);
    const toAmount = (value) => {
      const parsed = parseFloat(value || 0);
      return Number.isFinite(parsed) ? parsed : 0;
    };
    const posMap = new Map();
    const getBucket = (rawPos) => {
      const key = gstPlaceOfSupplyKey(rawPos);
      if (!posMap.has(key)) {
        posMap.set(key, {
          pos: rawPos || '',
          pos_label: formatGstPlaceOfSupply(rawPos),
          match_by: formatGstPlaceOfSupply(rawPos),
          gstr1_taxable: 0,
          gstr1_igst: 0,
          gstr1_cgst: 0,
          gstr1_sgst: 0,
          gstr1_cess: 0,
          gstr1_count: 0,
          books_taxable: 0,
          books_igst: 0,
          books_cgst: 0,
          books_sgst: 0,
          books_cess: 0,
          books_count: 0,
          gstr1_transactions: [],
          books_transactions: [],
          tagged_pairs: [],
          gstr1_seen_ids: new Set(),
          books_seen_ids: new Set(),
        });
      }
      return posMap.get(key);
    };

    result.rows.forEach((row) => {
      const rawPos = row.gstr1_place_of_supply || row.books_place_of_supply || '';
      const bucket = getBucket(rawPos);
      const gstr1Transaction = {
        id: row.gstr1_id,
        tag_id: row.tag_id,
        invoice_type: row.gstr1_invoice_type,
        return_period: row.gstr1_return_period,
        invoice_number: row.gstr1_invoice_number,
        invoice_date: row.gstr1_invoice_date,
        receiver_name: row.gstr1_receiver_name,
        receiver_gstin: row.gstr1_receiver_gstin,
        place_of_supply: row.gstr1_place_of_supply,
        match_by: formatGstPlaceOfSupply(row.gstr1_place_of_supply),
        taxable_value: row.gstr1_taxable_value,
        igst: row.gstr1_igst,
        cgst: row.gstr1_cgst,
        sgst: row.gstr1_sgst,
        cess: row.gstr1_cess,
        invoice_value: row.gstr1_invoice_value,
        rate: row.gstr1_rate,
      };
      const booksTransaction = {
        id: row.books_sales_id,
        tag_id: row.tag_id,
        invoice_type: row.books_invoice_type,
        return_period: row.books_return_period,
        invoice_number: row.books_invoice_number,
        invoice_date: row.books_invoice_date,
        book_date: row.books_book_date,
        customer_name: row.books_customer_name,
        customer_gstin: row.books_customer_gstin,
        place_of_supply: row.books_place_of_supply,
        match_by: formatGstPlaceOfSupply(row.books_place_of_supply),
        taxable_value: row.books_taxable_value,
        igst: row.books_igst,
        cgst: row.books_cgst,
        sgst: row.books_sgst,
        cess: row.books_cess,
        invoice_value: row.books_invoice_value,
        rate: row.books_rate,
      };

      if (!bucket.gstr1_seen_ids.has(row.gstr1_id)) {
        bucket.gstr1_seen_ids.add(row.gstr1_id);
        bucket.gstr1_taxable += toAmount(row.gstr1_taxable_value);
        bucket.gstr1_igst += toAmount(row.gstr1_igst);
        bucket.gstr1_cgst += toAmount(row.gstr1_cgst);
        bucket.gstr1_sgst += toAmount(row.gstr1_sgst);
        bucket.gstr1_cess += toAmount(row.gstr1_cess);
        bucket.gstr1_count += 1;
        bucket.gstr1_transactions.push(gstr1Transaction);
      }
      if (!bucket.books_seen_ids.has(row.books_sales_id)) {
        bucket.books_seen_ids.add(row.books_sales_id);
        bucket.books_taxable += toAmount(row.books_taxable_value);
        bucket.books_igst += toAmount(row.books_igst);
        bucket.books_cgst += toAmount(row.books_cgst);
        bucket.books_sgst += toAmount(row.books_sgst);
        bucket.books_cess += toAmount(row.books_cess);
        bucket.books_count += 1;
        bucket.books_transactions.push(booksTransaction);
      }
      bucket.tagged_pairs.push({
        tag_id: row.tag_id,
        match_type: row.match_type,
        match_score: row.match_score,
        match_fields: row.match_fields,
        tagged_at: row.tagged_at,
        notes: row.notes,
        match_by: bucket.pos_label,
        gstr1: gstr1Transaction,
        books: booksTransaction,
      });
    });

    const records = Array.from(posMap.values()).map((row) => {
      const { gstr1_seen_ids, books_seen_ids, ...record } = row;
      return {
        ...record,
        tagged_count: row.tagged_pairs.length,
        diff_taxable: row.gstr1_taxable - row.books_taxable,
        diff_igst: row.gstr1_igst - row.books_igst,
        diff_cgst: row.gstr1_cgst - row.books_cgst,
        diff_sgst: row.gstr1_sgst - row.books_sgst,
        diff_cess: row.gstr1_cess - row.books_cess,
        diff_total: (row.gstr1_taxable + row.gstr1_igst + row.gstr1_cgst + row.gstr1_sgst + row.gstr1_cess)
          - (row.books_taxable + row.books_igst + row.books_cgst + row.books_sgst + row.books_cess),
        status: Math.abs(row.gstr1_taxable - row.books_taxable) < 1
          && Math.abs(row.gstr1_igst - row.books_igst) < 1
          && Math.abs(row.gstr1_cgst - row.books_cgst) < 1
          && Math.abs(row.gstr1_sgst - row.books_sgst) < 1
          && Math.abs(row.gstr1_cess - row.books_cess) < 1
          ? 'matched'
          : 'variance',
      };
    }).sort((left, right) => (left.pos_label || left.pos || '').localeCompare(right.pos_label || right.pos || ''));

    res.json({ success: true, data: { records } });
  } catch (error) {
    console.error('B2C tagged error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

module.exports = router;

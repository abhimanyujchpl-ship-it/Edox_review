const express = require('express');
const router = express.Router();
const pool = require('../config/database');
const authMiddleware = require('../middleware/auth');

router.use(authMiddleware);

// Helper to get month start/end dates from return period (MMYYYY)
const getMonthRange = (returnPeriod) => {
  if (!returnPeriod || returnPeriod.length !== 6) return { start: null, end: null };
  const month = parseInt(returnPeriod.substring(0, 2), 10);
  const year = parseInt(returnPeriod.substring(2), 10);
  const start = new Date(year, month - 1, 1);
  const end = new Date(year, month, 0); // Last day of month
  return { 
    start: start.toISOString().split('T')[0], 
    end: end.toISOString().split('T')[0] 
  };
};

const normalizeLabel = (value) => {
  if (!value) return '';
  return String(value)
    .toLowerCase()
    .replace(/[-_/]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
};

const normalizeNoteType = (value) => {
  const v = normalizeLabel(value);
  if (!v) return '';
  if (v.includes('credit') || v === 'cn' || v === 'c') return 'credit note';
  if (v.includes('debit') || v === 'dn' || v === 'd') return 'debit note';
  if (v.includes('invoice')) return 'invoice';
  return v;
};

const resolveGstr1Category = (invoice) => {
  const noteType = normalizeNoteType(invoice.note_type);
  const invoiceType = normalizeLabel(invoice.invoice_type);
  const key = `${noteType}|${invoiceType}`;

  const map = {
    'invoice|regular b2b': 'b2b',
    'invoice|regular b2cl': 'b2cLarge',
    'invoice|regular b2cs': 'b2cSmall',
    'debit note|supplies with payment of tax': 'cdnr',
    'credit note|supplies with payment of tax': 'cdnr',
    'debit note|supplies without payment of tax': 'cdnur',
    'credit note|supplies without payment of tax': 'cdnur',
    'invoice|deemed exports': 'exports',
    'invoice|exports wp': 'exports',
    'invoice|exports wop': 'exports',
    'invoice|exports - wp': 'exports',
    'invoice|exports - wop': 'exports',
    'invoice|nil rated': 'nilRated',
    'invoice|exempted': 'nilRated',
    'invoice|non gst supplies': 'nilRated',
    'invoice|non gst supply': 'nilRated',
    'invoice|supplies attracting reverse charge': 'nilRated',
  };

  return map[key] || null;
};

// ============================================
// GSTR-1 FILING VIEW
// Based on actual GSTR-1 filed data
// ============================================

/**
 * GET /api/reports/gstr1-filing/:clientId
 * Get GSTR-1 filing data from actual GSTR-1 returns
 */
router.get('/gstr1-filing/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId, returnPeriod, start_date, end_date } = req.query;

    if (!financialYearId || (!returnPeriod && !(start_date && end_date))) {
      return res.status(400).json({
        success: false,
        message: 'Financial year and return period or date range are required'
      });
    }

    let periodFilter = '';
    const params = [clientId, financialYearId];
    
    if (returnPeriod) {
      params.push(returnPeriod);
      periodFilter = ` AND return_period = $${params.length}`;
    } else if (start_date && end_date) {
      params.push(start_date, end_date);
      periodFilter = ` AND return_period >= $${params.length - 1} AND return_period <= $${params.length}`;
    }

    // Get actual GSTR-1 data from gstr1_data table
    const gstr1Query = `
      SELECT 
        id,
        invoice_number,
        invoice_date,
        return_period,
        receiver_name as customer_name,
        receiver_gstin as customer_gstin,
        place_of_supply,
        reverse_charge,
        invoice_type,
        invoice_value,
        taxable_value,
        igst,
        cgst,
        sgst,
        cess,
        rate,
        raw_data
      FROM gstr1_data
      WHERE client_id = $1 
        AND financial_year_id = $2
        ${periodFilter}
      ORDER BY invoice_date, invoice_number
    `;

    const result = await pool.query(gstr1Query, params);
    const gstr1Data = result.rows;

    // Categorize into GSTR-1 schedules based on invoice_type
    const b2b = []; // B2B - Invoices to registered dealers
    const b2cLarge = []; // B2C Large - Inter-state > 2.5L to unregistered
    const b2cSmall = []; // B2C Small - Other unregistered
    const cdnr = []; // Credit/Debit notes to registered
    const cdnur = []; // Credit/Debit notes to unregistered
    const nilRated = []; // Nil rated, exempted
    const exports = []; // Export invoices

    gstr1Data.forEach((invoice) => {
      const invType = (invoice.invoice_type || '').toUpperCase();
      
      if (invType === 'B2B') {
        b2b.push(invoice);
      } else if (invType === 'B2CL') {
        b2cLarge.push(invoice);
      } else if (invType === 'B2CS' || invType === 'B2C') {
        b2cSmall.push(invoice);
      } else if (invType === 'CDNR' || invType.includes('CDNR-C') || invType.includes('CDNR-D')) {
        // CDNR, CDNR-C, CDNR-D all go to credit/debit notes to registered
        cdnr.push(invoice);
      } else if (invType === 'CDNUR' || invType.includes('CDNUR-C') || invType.includes('CDNUR-D')) {
        // CDNUR, CDNUR-C, CDNUR-D all go to credit/debit notes to unregistered
        cdnur.push(invoice);
      } else if (invType === 'EXP' || invType.includes('EXPORT') || invType === 'SEZWP' || invType === 'SEZWOP') {
        exports.push(invoice);
      } else if (invType === 'NIL' || invType === 'EXEMPT' || invType === 'EXEMPTED' || invType === 'NIL RATED') {
        nilRated.push(invoice);
      } else {
        // Default categorization based on GSTIN presence
        const hasGstin = invoice.customer_gstin && invoice.customer_gstin.length === 15;
        const isInterState = parseFloat(invoice.igst || 0) > 0;
        const invoiceValue = parseFloat(invoice.invoice_value || invoice.taxable_value || 0);
        
        if (hasGstin) {
          b2b.push(invoice);
        } else if (isInterState && invoiceValue > 250000) {
          b2cLarge.push(invoice);
        } else {
          b2cSmall.push(invoice);
        }
      }
    });

    // Generate HSN Summary (from actual GSTR-1 data)
    const hsnMap = new Map();
    gstr1Data.forEach(inv => {
      const rawData = inv.raw_data || {};
      const hsn = rawData.hsn_code || 'NA';
      const rate = parseFloat(inv.rate || 0);
      const key = `${hsn}_${rate}`;
      
      if (!hsnMap.has(key)) {
        hsnMap.set(key, {
          hsn_code: hsn,
          description: inv.description || '',
          uqc: 'NOS',
          quantity: 0,
          taxable_value: 0,
          igst: 0,
          cgst: 0,
          sgst: 0,
          cess: 0,
          rate: rate,
          invoices: []
        });
      }
      
      const entry = hsnMap.get(key);
      entry.quantity += 1;
      entry.taxable_value += parseFloat(inv.taxable_value || 0);
      entry.igst += parseFloat(inv.igst || 0);
      entry.cgst += parseFloat(inv.cgst || 0);
      entry.sgst += parseFloat(inv.sgst || 0);
      entry.cess += parseFloat(inv.cess || 0);
      entry.invoices.push(inv.id);
    });
    const hsnSummary = Array.from(hsnMap.values());

    // Generate B2B Summary grouped by GSTIN
    const b2bByGstin = new Map();
    b2b.forEach(inv => {
      const gstin = inv.customer_gstin;
      if (!b2bByGstin.has(gstin)) {
        b2bByGstin.set(gstin, {
          gstin: gstin,
          customer_name: inv.customer_name,
          invoices: [],
          total_taxable: 0,
          total_igst: 0,
          total_cgst: 0,
          total_sgst: 0,
          total_cess: 0,
          invoice_count: 0
        });
      }
      const entry = b2bByGstin.get(gstin);
      entry.invoices.push(inv);
      entry.total_taxable += parseFloat(inv.taxable_value || 0);
      entry.total_igst += parseFloat(inv.igst || 0);
      entry.total_cgst += parseFloat(inv.cgst || 0);
      entry.total_sgst += parseFloat(inv.sgst || 0);
      entry.total_cess += parseFloat(inv.cess || 0);
      entry.invoice_count++;
    });

    // Calculate totals
    const calcTotals = (arr) => ({
      count: arr.length,
      taxable_value: arr.reduce((s, i) => s + parseFloat(i.taxable_value || 0), 0),
      igst: arr.reduce((s, i) => s + parseFloat(i.igst || 0), 0),
      cgst: arr.reduce((s, i) => s + parseFloat(i.cgst || 0), 0),
      sgst: arr.reduce((s, i) => s + parseFloat(i.sgst || 0), 0),
      cess: arr.reduce((s, i) => s + parseFloat(i.cess || 0), 0),
      invoice_value: arr.reduce((s, i) => s + parseFloat(i.invoice_value || i.taxable_value || 0), 0)
    });

    // Document summary - invoice number series
    const docSummary = [];
    const cdnTypes = ['CDNR', 'CDNUR', 'CDNR-C', 'CDNR-D', 'CDNUR-C', 'CDNUR-D'];
    const invoiceNos = gstr1Data
      .filter(i => !cdnTypes.some(t => (i.invoice_type || '').toUpperCase() === t || (i.invoice_type || '').toUpperCase().includes(t)))
      .map(i => i.invoice_number)
      .sort();
    
    if (invoiceNos.length > 0) {
      docSummary.push({
        doc_type: 'Invoices',
        from: invoiceNos[0],
        to: invoiceNos[invoiceNos.length - 1],
        total: invoiceNos.length,
        cancelled: 0 // Would need additional logic to track
      });
    }

    const noteNos = gstr1Data
      .filter(i => cdnTypes.some(t => (i.invoice_type || '').toUpperCase() === t || (i.invoice_type || '').toUpperCase().includes(t)))
      .map(i => i.invoice_number)
      .sort();
    
    if (noteNos.length > 0) {
      docSummary.push({
        doc_type: 'Credit/Debit Notes',
        from: noteNos[0],
        to: noteNos[noteNos.length - 1],
        total: noteNos.length,
        cancelled: 0
      });
    }

    res.json({
      success: true,
      data: {
        returnPeriod,
        totalRecords: gstr1Data.length,
        summary: {
          b2b: calcTotals(b2b),
          b2cLarge: calcTotals(b2cLarge),
          b2cSmall: calcTotals(b2cSmall),
          cdnr: calcTotals(cdnr),
          cdnur: calcTotals(cdnur),
          exports: calcTotals(exports),
          nilRated: calcTotals(nilRated),
          totalTaxable: gstr1Data.reduce((s, i) => s + parseFloat(i.taxable_value || 0), 0),
          totalTax: gstr1Data.reduce((s, i) => 
            s + parseFloat(i.igst || 0) + parseFloat(i.cgst || 0) + parseFloat(i.sgst || 0), 0),
          totalCess: gstr1Data.reduce((s, i) => s + parseFloat(i.cess || 0), 0)
        },
        schedules: {
          b2b: Array.from(b2bByGstin.values()),
          b2cLarge,
          b2cSmall,
          cdnr,
          cdnur,
          exports,
          nilRated
        },
        hsnSummary,
        documentSummary: docSummary
      }
    });
  } catch (error) {
    console.error('GSTR-1 filing error:', error);
    res.status(500).json({ success: false, message: 'Failed to generate GSTR-1 filing data' });
  }
});

/**
 * GET /api/reports/gstr1-filing/:clientId/drilldown
 * Get drill-down details for a specific schedule
 */
router.get('/gstr1-filing/:clientId/drilldown', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId, returnPeriod, schedule, gstin, hsn, rate } = req.query;

    if (!financialYearId || !returnPeriod) {
      return res.status(400).json({
        success: false,
        message: 'Financial year and return period are required'
      });
    }

    const { start, end } = getMonthRange(returnPeriod);

    let query = `
      SELECT 
        b.id,
        b.invoice_number,
        b.invoice_date,
        b.book_date,
        b.customer_name,
        b.customer_gstin,
        b.place_of_supply,
        b.reverse_charge,
        b.invoice_type,
        b.note_type,
        b.invoice_value,
        b.taxable_value,
        b.igst,
        b.cgst,
        b.sgst,
        b.cess,
        b.rate,
        b.hsn_code
      FROM books_sales b
      INNER JOIN gstr1_books_tags t ON b.id = t.books_sales_id
      WHERE b.client_id = $1 
        AND b.financial_year_id = $2
        AND COALESCE(b.book_date, b.invoice_date) >= $3::date
        AND COALESCE(b.book_date, b.invoice_date) <= $4::date
        AND t.is_confirmed = true
        AND t.match_score >= 99.5
    `;
    const params = [clientId, financialYearId, start, end];

    // Add schedule-specific filters
    if (schedule === 'b2b' && gstin) {
      params.push(gstin);
      query += ` AND b.customer_gstin = $${params.length}`;
    } else if (schedule === 'hsn' && hsn) {
      params.push(hsn);
      query += ` AND COALESCE(b.hsn_code, 'NA') = $${params.length}`;
      if (rate !== undefined) {
        params.push(rate);
        query += ` AND COALESCE(b.rate, 0) = $${params.length}`;
      }
    }

    query += ` ORDER BY COALESCE(b.book_date, b.invoice_date), b.invoice_number`;

    const result = await pool.query(query, params);

    res.json({
      success: true,
      data: {
        schedule,
        records: result.rows
      }
    });
  } catch (error) {
    console.error('GSTR-1 drilldown error:', error);
    res.status(500).json({ success: false, message: 'Failed to get drill-down data' });
  }
});


// ============================================
// GSTR-3B FILING VIEW
// Based on actual GSTR-1, GSTR-2B, and GSTR-3B filed data
// ============================================

/**
 * GET /api/reports/gstr3b-filing/:clientId
 * Get GSTR-3B filing data from actual returns
 */
router.get('/gstr3b-filing/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId, returnPeriod, start_date, end_date } = req.query;

    if (!financialYearId || (!returnPeriod && !(start_date && end_date))) {
      return res.status(400).json({
        success: false,
        message: 'Financial year and return period or date range are required'
      });
    }

    let periodFilter = '';
    const params = [clientId, financialYearId];
    
    if (returnPeriod) {
      params.push(returnPeriod);
      periodFilter = ` AND return_period = $${params.length}`;
    } else if (start_date && end_date) {
      params.push(start_date, end_date);
      periodFilter = ` AND return_period >= $${params.length - 1} AND return_period <= $${params.length}`;
    }

    // =====================
    // Get actual GSTR-3B data if available
    // =====================
    const gstr3bQuery = `
      SELECT * FROM gstr3b_data 
      WHERE client_id = $1 AND financial_year_id = $2${periodFilter}
    `;
    const gstr3bResult = await pool.query(gstr3bQuery, params);
    const gstr3bFiled = gstr3bResult.rows[0] || null;

    // =====================
    // TABLE 3.1 & 3.2 - OUTWARD SUPPLIES (from GSTR-1 data)
    // =====================
    const gstr1Query = `
      SELECT 
        id,
        invoice_number,
        invoice_date,
        return_period,
        receiver_name as customer_name,
        receiver_gstin as customer_gstin,
        place_of_supply,
        reverse_charge,
        invoice_type,
        invoice_value,
        taxable_value,
        igst,
        cgst,
        sgst,
        cess,
        rate
      FROM gstr1_data
      WHERE client_id = $1 AND financial_year_id = $2${periodFilter}
      ORDER BY invoice_date
    `;

    const gstr1Result = await pool.query(gstr1Query, params);
    const gstr1Data = gstr1Result.rows;

    // Table 3.1 categorization based on GSTR-1 data
    const table3_1 = {
      a: { // Outward taxable supplies (other than zero rated, nil rated and exempted)
        description: 'Outward taxable supplies (other than zero rated, nil rated and exempted)',
        taxable_value: 0,
        igst: 0,
        cgst: 0,
        sgst: 0,
        cess: 0,
        invoices: []
      },
      b: { // Outward taxable supplies (zero rated)
        description: 'Outward taxable supplies (zero rated)',
        taxable_value: 0,
        igst: 0,
        cgst: 0,
        sgst: 0,
        cess: 0,
        invoices: []
      },
      c: { // Other outward supplies (Nil rated, exempted)
        description: 'Other outward supplies (Nil rated, exempted)',
        taxable_value: 0,
        igst: 0,
        cgst: 0,
        sgst: 0,
        cess: 0,
        invoices: []
      },
      d: { // Inward supplies liable to reverse charge
        description: 'Inward supplies liable to reverse charge',
        taxable_value: 0,
        igst: 0,
        cgst: 0,
        sgst: 0,
        cess: 0,
        invoices: []
      },
      e: { // Non-GST outward supplies
        description: 'Non-GST outward supplies',
        taxable_value: 0,
        invoices: []
      }
    };

    // Table 3.2 - Interstate supplies to unregistered/composition dealers
    const table3_2 = {
      unregistered: {
        pos_wise: new Map(),
        total_taxable: 0,
        total_igst: 0,
        invoices: []
      },
      composition: {
        pos_wise: new Map(),
        total_taxable: 0,
        total_igst: 0,
        invoices: []
      }
    };

    // Helper to check if credit note - CDNR/CDNUR without suffix are credit notes
    // CDNR-D/CDNUR-D are debit notes (additions, not subtractions)
    const isCreditNote = (invoiceType) => {
      const it = (invoiceType || '').toUpperCase();
      // Plain CDNR/CDNUR are credit notes, as are CDNR-C/CDNUR-C
      // But CDNR-D/CDNUR-D are debit notes
      if (it.includes('CDNR-D') || it.includes('CDNUR-D')) return false;
      return it === 'CDNR' || it === 'CDNUR' || it.includes('CDNR-C') || it.includes('CDNUR-C');
    };

    gstr1Data.forEach(invoice => {
      const invType = (invoice.invoice_type || '').toUpperCase();
      const hasGstin = invoice.customer_gstin && invoice.customer_gstin.length === 15;
      const isInterState = parseFloat(invoice.igst || 0) > 0;
      const isNilRated = parseFloat(invoice.rate || 0) === 0 && 
                         parseFloat(invoice.igst || 0) === 0 && 
                         parseFloat(invoice.cgst || 0) === 0 && 
                         parseFloat(invoice.sgst || 0) === 0;
      const isZeroRated = invType.includes('EXPORT') || invType.includes('SEZ') || invType === 'EXP';

      // Credit notes should reduce the values
      const multiplier = isCreditNote(invType) ? -1 : 1;

      const taxable = multiplier * parseFloat(invoice.taxable_value || 0);
      const igst = multiplier * parseFloat(invoice.igst || 0);
      const cgst = multiplier * parseFloat(invoice.cgst || 0);
      const sgst = multiplier * parseFloat(invoice.sgst || 0);
      const cess = multiplier * parseFloat(invoice.cess || 0);

      if (isZeroRated) {
        table3_1.b.taxable_value += taxable;
        table3_1.b.igst += igst;
        table3_1.b.cgst += cgst;
        table3_1.b.sgst += sgst;
        table3_1.b.cess += cess;
        table3_1.b.invoices.push(invoice);
      } else if (isNilRated) {
        table3_1.c.taxable_value += taxable;
        table3_1.c.igst += igst;
        table3_1.c.cgst += cgst;
        table3_1.c.sgst += sgst;
        table3_1.c.cess += cess;
        table3_1.c.invoices.push(invoice);
      } else {
        table3_1.a.taxable_value += taxable;
        table3_1.a.igst += igst;
        table3_1.a.cgst += cgst;
        table3_1.a.sgst += sgst;
        table3_1.a.cess += cess;
        table3_1.a.invoices.push(invoice);
      }

      // Table 3.2 - Inter-state supplies to unregistered
      if (!hasGstin && isInterState && multiplier > 0) {
        const pos = invoice.place_of_supply || 'Unknown';
        if (!table3_2.unregistered.pos_wise.has(pos)) {
          table3_2.unregistered.pos_wise.set(pos, { taxable: 0, igst: 0, invoices: [] });
        }
        const entry = table3_2.unregistered.pos_wise.get(pos);
        entry.taxable += taxable;
        entry.igst += igst;
        entry.invoices.push(invoice);
        table3_2.unregistered.total_taxable += taxable;
        table3_2.unregistered.total_igst += igst;
        table3_2.unregistered.invoices.push(invoice);
      }
    });

    // =====================
    // TABLE 4 - ELIGIBLE ITC (from GSTR-2B data)
    // =====================
    const gstr2bQuery = `
      SELECT 
        id,
        invoice_number,
        invoice_date,
        return_period,
        supplier_name,
        supplier_gstin,
        place_of_supply,
        reverse_charge,
        document_type,
        note_type,
        invoice_value,
        taxable_value,
        igst,
        cgst,
        sgst,
        cess,
        tax_rate as rate,
        itc_availability
      FROM gstr2b_data
      WHERE client_id = $1 AND financial_year_id = $2${periodFilter}
      ORDER BY invoice_date
    `;

    const gstr2bResult = await pool.query(gstr2bQuery, params);
    const gstr2bData = gstr2bResult.rows;

    // Helper to check if ITC available
    const isItcAvailable = (value) => {
      const normalized = String(value || '').trim().toLowerCase();
      if (!normalized) return true; // Default to available if not specified
      if (['y', 'yes', 'available', 'avail', 'true', 'eligible'].includes(normalized)) return true;
      if (['n', 'no', 'not available', 'unavailable', 'false', 'ineligible'].includes(normalized)) return false;
      return normalized.includes('avail') || normalized.includes('elig');
    };

    // Helper to check if GSTR-2B credit note
    const isGstr2bCreditNote = (noteType) => {
      if (!noteType) return false;
      const nt = String(noteType).toUpperCase().trim();
      return nt === 'C' || nt === 'CN' || nt.includes('CREDIT');
    };

    // Table 4 - Eligible ITC
    const table4 = {
      A: { // ITC Available
        import_goods: { igst: 0, cgst: 0, sgst: 0, cess: 0, invoices: [] },
        import_services: { igst: 0, cgst: 0, sgst: 0, cess: 0, invoices: [] },
        reverse_charge: { igst: 0, cgst: 0, sgst: 0, cess: 0, invoices: [] },
        isd: { igst: 0, cgst: 0, sgst: 0, cess: 0, invoices: [] },
        all_other: { igst: 0, cgst: 0, sgst: 0, cess: 0, invoices: [] },
        total: { igst: 0, cgst: 0, sgst: 0, cess: 0 }
      },
      B: { // ITC Reversed
        rule_42: { igst: 0, cgst: 0, sgst: 0, cess: 0 },
        rule_43: { igst: 0, cgst: 0, sgst: 0, cess: 0 },
        others: { igst: 0, cgst: 0, sgst: 0, cess: 0 },
        total: { igst: 0, cgst: 0, sgst: 0, cess: 0 }
      },
      C: { // Net ITC Available
        igst: 0,
        cgst: 0,
        sgst: 0,
        cess: 0
      },
      D: { // Other Details
        itc_reclaimed: { igst: 0, cgst: 0, sgst: 0, cess: 0 },
        ineligible_rule_38_42_43: { igst: 0, cgst: 0, sgst: 0, cess: 0 }
      }
    };

    gstr2bData.forEach(invoice => {
      // Only process ITC available invoices
      if (!isItcAvailable(invoice.itc_availability)) return;

      // Credit notes reduce ITC
      const multiplier = isGstr2bCreditNote(invoice.note_type) ? -1 : 1;

      const igst = multiplier * parseFloat(invoice.igst || 0);
      const cgst = multiplier * parseFloat(invoice.cgst || 0);
      const sgst = multiplier * parseFloat(invoice.sgst || 0);
      const cess = multiplier * parseFloat(invoice.cess || 0);
      
      const docType = (invoice.document_type || '').toUpperCase();
      const isReverseCharge = invoice.reverse_charge?.toUpperCase() === 'Y' || 
                              invoice.reverse_charge?.toUpperCase() === 'YES';
      const isImport = docType.includes('IMPORT') || docType.includes('IMPG') || docType.includes('IMPGSEZ');
      const isISD = docType.includes('ISD');

      if (isImport) {
        table4.A.import_goods.igst += igst;
        table4.A.import_goods.cgst += cgst;
        table4.A.import_goods.sgst += sgst;
        table4.A.import_goods.cess += cess;
        table4.A.import_goods.invoices.push(invoice);
      } else if (isISD) {
        table4.A.isd.igst += igst;
        table4.A.isd.cgst += cgst;
        table4.A.isd.sgst += sgst;
        table4.A.isd.cess += cess;
        table4.A.isd.invoices.push(invoice);
      } else if (isReverseCharge) {
        table4.A.reverse_charge.igst += igst;
        table4.A.reverse_charge.cgst += cgst;
        table4.A.reverse_charge.sgst += sgst;
        table4.A.reverse_charge.cess += cess;
        table4.A.reverse_charge.invoices.push(invoice);
      } else {
        table4.A.all_other.igst += igst;
        table4.A.all_other.cgst += cgst;
        table4.A.all_other.sgst += sgst;
        table4.A.all_other.cess += cess;
        table4.A.all_other.invoices.push(invoice);
      }
    });

    // Calculate totals for Table 4
    table4.A.total.igst = table4.A.import_goods.igst + table4.A.import_services.igst + 
                          table4.A.reverse_charge.igst + table4.A.isd.igst + table4.A.all_other.igst;
    table4.A.total.cgst = table4.A.import_goods.cgst + table4.A.import_services.cgst + 
                          table4.A.reverse_charge.cgst + table4.A.isd.cgst + table4.A.all_other.cgst;
    table4.A.total.sgst = table4.A.import_goods.sgst + table4.A.import_services.sgst + 
                          table4.A.reverse_charge.sgst + table4.A.isd.sgst + table4.A.all_other.sgst;
    table4.A.total.cess = table4.A.import_goods.cess + table4.A.import_services.cess + 
                          table4.A.reverse_charge.cess + table4.A.isd.cess + table4.A.all_other.cess;

    // Net ITC = Total Available - Reversed
    table4.C.igst = table4.A.total.igst - table4.B.total.igst;
    table4.C.cgst = table4.A.total.cgst - table4.B.total.cgst;
    table4.C.sgst = table4.A.total.sgst - table4.B.total.sgst;
    table4.C.cess = table4.A.total.cess - table4.B.total.cess;

    // =====================
    // TABLE 5 - EXEMPT, NIL-RATED AND NON-GST INWARD SUPPLIES
    // =====================
    const table5 = {
      inter_state: {
        nil_rated: 0,
        exempted: 0,
        non_gst: 0,
        invoices: []
      },
      intra_state: {
        nil_rated: 0,
        exempted: 0,
        non_gst: 0,
        invoices: []
      }
    };

    // =====================
    // TABLE 6.1 - PAYMENT OF TAX
    // =====================
    const table6_1 = {
      igst: {
        tax_payable: table3_1.a.igst + table3_1.b.igst,
        itc_utilized: Math.min(table4.C.igst, table3_1.a.igst + table3_1.b.igst),
        cash_payable: 0
      },
      cgst: {
        tax_payable: table3_1.a.cgst,
        itc_utilized: Math.min(table4.C.cgst, table3_1.a.cgst),
        cash_payable: 0
      },
      sgst: {
        tax_payable: table3_1.a.sgst,
        itc_utilized: Math.min(table4.C.sgst, table3_1.a.sgst),
        cash_payable: 0
      },
      cess: {
        tax_payable: table3_1.a.cess + table3_1.b.cess,
        itc_utilized: Math.min(table4.C.cess, table3_1.a.cess + table3_1.b.cess),
        cash_payable: 0
      }
    };

    // Calculate cash payable
    table6_1.igst.cash_payable = Math.max(0, table6_1.igst.tax_payable - table6_1.igst.itc_utilized);
    table6_1.cgst.cash_payable = Math.max(0, table6_1.cgst.tax_payable - table6_1.cgst.itc_utilized);
    table6_1.sgst.cash_payable = Math.max(0, table6_1.sgst.tax_payable - table6_1.sgst.itc_utilized);
    table6_1.cess.cash_payable = Math.max(0, table6_1.cess.tax_payable - table6_1.cess.itc_utilized);

    // Convert Map to array for JSON
    const table3_2_formatted = {
      unregistered: {
        pos_wise: Array.from(table3_2.unregistered.pos_wise.entries()).map(([pos, data]) => ({
          place_of_supply: pos,
          ...data
        })),
        total_taxable: table3_2.unregistered.total_taxable,
        total_igst: table3_2.unregistered.total_igst,
        invoice_count: table3_2.unregistered.invoices.length
      },
      composition: {
        pos_wise: Array.from(table3_2.composition.pos_wise.entries()).map(([pos, data]) => ({
          place_of_supply: pos,
          ...data
        })),
        total_taxable: table3_2.composition.total_taxable,
        total_igst: table3_2.composition.total_igst,
        invoice_count: table3_2.composition.invoices.length
      }
    };

    res.json({
      success: true,
      data: {
        returnPeriod,
        gstr1Count: gstr1Data.length,
        gstr2bCount: gstr2bData.length,
        gstr3bFiled: gstr3bFiled ? true : false,
        table3_1: {
          a: {
            ...table3_1.a,
            invoice_count: table3_1.a.invoices.length
          },
          b: {
            ...table3_1.b,
            invoice_count: table3_1.b.invoices.length
          },
          c: {
            ...table3_1.c,
            invoice_count: table3_1.c.invoices.length
          },
          d: {
            ...table3_1.d,
            invoice_count: table3_1.d.invoices.length
          },
          e: {
            ...table3_1.e,
            invoice_count: table3_1.e.invoices.length
          }
        },
        table3_2: table3_2_formatted,
        table4,
        table5,
        table6_1,
        // Include actual filed GSTR-3B data if available
        gstr3b_filed_data: gstr3bFiled,
        // Include raw data for drill-downs
        _raw: {
          gstr1: gstr1Data,
          gstr2b: gstr2bData
        }
      }
    });
  } catch (error) {
    console.error('GSTR-3B filing error:', error);
    res.status(500).json({ success: false, message: 'Failed to generate GSTR-3B filing data' });
  }
});

/**
 * GET /api/reports/gstr3b-filing/:clientId/drilldown
 * Get drill-down details for a specific table
 */
router.get('/gstr3b-filing/:clientId/drilldown', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId, returnPeriod, table, section } = req.query;

    if (!financialYearId || !returnPeriod || !table) {
      return res.status(400).json({
        success: false,
        message: 'Financial year, return period, and table are required'
      });
    }

    const { start, end } = getMonthRange(returnPeriod);

    let query;
    const params = [clientId, financialYearId, start, end];

    if (table === '3.1' || table === '3.2') {
      // Sales drill-down
      query = `
        SELECT 
          b.id,
          b.invoice_number,
          b.invoice_date,
          b.book_date,
          b.customer_name,
          b.customer_gstin,
          b.place_of_supply,
          b.reverse_charge,
          b.invoice_type,
          b.invoice_value,
          b.taxable_value,
          b.igst,
          b.cgst,
          b.sgst,
          b.cess,
          b.rate
        FROM books_sales b
        INNER JOIN gstr1_books_tags t ON b.id = t.books_sales_id
        WHERE b.client_id = $1 
          AND b.financial_year_id = $2
          AND COALESCE(b.book_date, b.invoice_date) >= $3::date
          AND COALESCE(b.book_date, b.invoice_date) <= $4::date
          AND t.is_confirmed = true
          AND t.match_score >= 99.5
        ORDER BY COALESCE(b.book_date, b.invoice_date), b.invoice_number
      `;
    } else if (table === '4') {
      // Purchases/ITC drill-down
      query = `
        SELECT 
          b.id,
          b.invoice_number,
          b.invoice_date,
          b.book_voucher_date,
          b.supplier_name,
          b.supplier_gstin,
          b.place_of_supply,
          b.reverse_charge,
          b.invoice_value,
          b.taxable_value,
          b.igst,
          b.cgst,
          b.sgst,
          b.cess,
          b.rate,
          b.itc_eligible
        FROM books_purchases b
        INNER JOIN gstr2b_purchases_tags t ON b.id = t.books_purchases_id
        WHERE b.client_id = $1 
          AND b.financial_year_id = $2
          AND COALESCE(b.book_voucher_date, b.invoice_date) >= $3::date
          AND COALESCE(b.book_voucher_date, b.invoice_date) <= $4::date
          AND t.is_confirmed = true
          AND t.match_score >= 99.5
        ORDER BY COALESCE(b.book_voucher_date, b.invoice_date), b.invoice_number
      `;
    } else {
      return res.status(400).json({ success: false, message: 'Invalid table specified' });
    }

    const result = await pool.query(query, params);

    res.json({
      success: true,
      data: {
        table,
        section,
        records: result.rows
      }
    });
  } catch (error) {
    console.error('GSTR-3B drilldown error:', error);
    res.status(500).json({ success: false, message: 'Failed to get drill-down data' });
  }
});

module.exports = router;

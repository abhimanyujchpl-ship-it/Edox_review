const express = require('express');
const multer = require('multer');
const xlsx = require('xlsx');
const path = require('path');
const fs = require('fs');
const pool = require('../config/database');
const authMiddleware = require('../middleware/auth');
const { createUploadRecord, finalizeUpload, recordValidationErrors } = require('../utils/uploadTracking');

const router = express.Router();
router.use(authMiddleware);

// Ensure Books Sales columns exist for new fields (lazy - only runs once)
let booksSalesColumnsEnsured = false;
const ensureBooksSalesColumns = async () => {
  if (booksSalesColumnsEnsured) return;
  booksSalesColumnsEnsured = true;
  await pool.query(`
    DO $$ 
    BEGIN 
        IF to_regclass('public.books_sales') IS NOT NULL THEN
          IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'books_sales' AND column_name = 'reverse_charge') THEN
            ALTER TABLE books_sales ADD COLUMN reverse_charge VARCHAR(10);
          END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'books_sales' AND column_name = 'applicable_tax_rate_pct') THEN
          ALTER TABLE books_sales ADD COLUMN applicable_tax_rate_pct DECIMAL(5, 2);
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'books_sales' AND column_name = 'invoice_type') THEN
          ALTER TABLE books_sales ADD COLUMN invoice_type VARCHAR(50);
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'books_sales' AND column_name = 'book_date') THEN
          ALTER TABLE books_sales ADD COLUMN book_date DATE;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'books_sales' AND column_name = 'return_period') THEN
          ALTER TABLE books_sales ADD COLUMN return_period VARCHAR(10);
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'books_sales' AND column_name = 'note_type') THEN
          ALTER TABLE books_sales ADD COLUMN note_type VARCHAR(20);
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'books_sales' AND column_name = 'ecommerce_gstin') THEN
          ALTER TABLE books_sales ADD COLUMN ecommerce_gstin VARCHAR(15);
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'books_sales' AND column_name = 'other_amount') THEN
          ALTER TABLE books_sales ADD COLUMN other_amount DECIMAL(15, 2) DEFAULT 0;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'books_sales' AND column_name = 'sales_ledger_name') THEN
          ALTER TABLE books_sales ADD COLUMN sales_ledger_name VARCHAR(255);
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'books_sales' AND column_name = 'vch_type') THEN
          ALTER TABLE books_sales ADD COLUMN vch_type VARCHAR(50);
        END IF;
          IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'books_sales' AND column_name = 'voucher_reference') THEN
            ALTER TABLE books_sales ADD COLUMN voucher_reference VARCHAR(100);
          END IF;
          IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'books_sales' AND column_name = 'gstin_id') THEN
            ALTER TABLE books_sales ADD COLUMN gstin_id INTEGER REFERENCES client_gstins(id);
          END IF;
        END IF;
      END $$;
    `);
  };

// Run lazily - don't block startup
setTimeout(() => ensureBooksSalesColumns().catch(e => console.error('ensureBooksSalesColumns:', e.message)), 6000);

// Ensure Books Purchases columns exist for new fields (lazy - only runs once)
let booksPurchasesColumnsEnsured = false;
const ensureBooksPurchasesColumns = async () => {
  if (booksPurchasesColumnsEnsured) return;
  booksPurchasesColumnsEnsured = true;
  await pool.query(`
    DO $$ 
    BEGIN 
        IF to_regclass('public.books_purchases') IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'books_purchases' AND column_name = 'book_voucher_number') THEN
          ALTER TABLE books_purchases ADD COLUMN book_voucher_number VARCHAR(100);
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'books_purchases' AND column_name = 'book_voucher_date') THEN
          ALTER TABLE books_purchases ADD COLUMN book_voucher_date DATE;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'books_purchases' AND column_name = 'return_period') THEN
          ALTER TABLE books_purchases ADD COLUMN return_period VARCHAR(10);
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'books_purchases' AND column_name = 'voucher_type') THEN
          ALTER TABLE books_purchases ADD COLUMN voucher_type VARCHAR(50);
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'books_purchases' AND column_name = 'reverse_charge') THEN
          ALTER TABLE books_purchases ADD COLUMN reverse_charge VARCHAR(10);
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'books_purchases' AND column_name = 'applicable_tax_rate_pct') THEN
          ALTER TABLE books_purchases ADD COLUMN applicable_tax_rate_pct DECIMAL(5, 2);
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'books_purchases' AND column_name = 'note_type') THEN
          ALTER TABLE books_purchases ADD COLUMN note_type VARCHAR(20);
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'books_purchases' AND column_name = 'other_amount') THEN
          ALTER TABLE books_purchases ADD COLUMN other_amount DECIMAL(15, 2) DEFAULT 0;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'books_purchases' AND column_name = 'boe_date') THEN
          ALTER TABLE books_purchases ADD COLUMN boe_date DATE;
        END IF;
          IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'books_purchases' AND column_name = 'boe_number') THEN
            ALTER TABLE books_purchases ADD COLUMN boe_number VARCHAR(100);
          END IF;
          IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'books_purchases' AND column_name = 'gstin_id') THEN
            ALTER TABLE books_purchases ADD COLUMN gstin_id INTEGER REFERENCES client_gstins(id);
          END IF;
        END IF;
      END $$;
    `);
  };

// Run lazily - don't block startup  
setTimeout(() => ensureBooksPurchasesColumns().catch(e => console.error('ensureBooksPurchasesColumns:', e.message)), 7000);

const resolvePrimaryGstinId = async (clientId, requestedGstinId) => {
  if (requestedGstinId) return Number(requestedGstinId) || null;
  const primary = await pool.query(
    `SELECT id FROM client_gstins WHERE client_id = $1 ORDER BY is_primary DESC, created_at LIMIT 1`,
    [clientId]
  );
  return primary.rows[0]?.id || null;
};

// Configure multer for file uploads
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const uploadDir = path.join(__dirname, '../uploads');
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    cb(null, `${Date.now()}-${file.originalname}`);
  },
});

const upload = multer({
  storage,
  fileFilter: (req, file, cb) => {
    const allowedTypes = ['.xlsx', '.xls', '.csv'];
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowedTypes.includes(ext)) {
      cb(null, true);
    } else {
      cb(new Error('Only Excel and CSV files are allowed'));
    }
  },
  limits: { fileSize: 10 * 1024 * 1024 },
});

// Helper function to parse Excel/CSV
// Do NOT use cellDates: true - it creates incorrect Date objects
// Instead, we get raw serial numbers and convert them correctly via xlsx.SSF.parse_date_code()
const parseExcelFile = (filePath) => {
  const workbook = xlsx.readFile(filePath);
  const sheetName = workbook.SheetNames[0];
  return xlsx.utils.sheet_to_json(workbook.Sheets[sheetName], { raw: true, defval: '' });
};

const parseNumber = (value, fallback = 0) => {
  if (value === null || value === undefined || value === '') return fallback;
  const cleaned = String(value).replace(/,/g, '').trim();
  const n = parseFloat(cleaned);
  return Number.isFinite(n) ? n : fallback;
};

const parseDateValue = (value) => {
  if (value === null || value === undefined || value === '') return null;
  
  // Handle JavaScript Date objects from xlsx/csv: use local components to keep calendar date
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  
  // Handle Excel serial date numbers using xlsx library's correct conversion
  if (typeof value === 'number' && Number.isFinite(value)) {
    const parsed = xlsx.SSF.parse_date_code(value);
    if (parsed && parsed.y && parsed.m && parsed.d) {
      return `${parsed.y}-${String(parsed.m).padStart(2, '0')}-${String(parsed.d).padStart(2, '0')}`;
    }
    return null;
  }
  
  const s = String(value).trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const ymd = s.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
  if (ymd) {
    const [, y, m, d] = ymd;
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }
  const dmy = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
  if (dmy) {
    const [, d, m, yRaw] = dmy;
    const yNum = yRaw.length === 2 ? (Number(yRaw) >= 50 ? `19${yRaw}` : `20${yRaw}`) : yRaw;
    return `${yNum}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }
  return null;
};

const getReturnPeriodFromDate = (value) => {
  if (!value) return null;
  const parts = String(value).split('-');
  if (parts.length < 2) return null;
  const [year, month] = parts;
  if (!year || !month) return null;
  return `${String(month).padStart(2, '0')}${year}`;
};

const normalizeYesNo = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const s = String(value).trim().toLowerCase();
  if (['y', 'yes', 'true', '1'].includes(s)) return 'Yes';
  if (['n', 'no', 'false', '0'].includes(s)) return 'No';
  return String(value).trim();
};

// Helper to normalize sales data
const normalizeSalesData = (data) => {
  return data.map((row) => ({
    invoice_number: row['Invoice Number'] || row['Invoice No'] || row['Inv No'] || row['Bill No'] || '',
    invoice_date: parseDateValue(row['Invoice Date'] || row['Date'] || row['Bill Date'] || ''),
    book_date: parseDateValue(
      row['Book Date'] ||
      row['Book Voucher Date'] ||
      row['Voucher Date'] ||
      row['Posting Date'] ||
      row['Book Entry Date'] ||
      ''
    ),
    customer_name: row['Customer Name'] || row['Party Name'] || row['Buyer Name'] || row['Name'] || '',
    customer_gstin: row['Customer GSTIN'] || row['GSTIN'] || row['Buyer GSTIN'] || '',
    place_of_supply: row['Place of Supply'] || row['POS'] || row['State'] || '',
    reverse_charge: normalizeYesNo(
      row['Reverse Charge - Yes/No'] ||
      row['Reverse Charge (Yes/No)'] ||
      row['Reverse Charge'] ||
      row['Reverse Charge Applicable']
    ),
    applicable_tax_rate_pct: (() => {
      const v =
        row['Applicable % of Tax Rate'] ||
        row['Applicable % of Tax Rate (only for leasing business)'] ||
        row['Applicable Tax Rate %'] ||
        row['Applicable % Tax Rate'];
      return parseNumber(v, null);
    })(),
    invoice_type: row['Invoice Type'] || row['Invoice Type (GSTR-1)'] || row['Invoice Type (Books)'] || '',
    note_type: row['Note Type'] || '',
    ecommerce_gstin: row['E-Commerce GSTIN'] || row['E Commerce GSTIN'] || row['Ecom GSTIN'] || '',
    other_amount: parseNumber(row['Other Amount'] || row['Other Amounts'] || 0, 0),
    sales_ledger_name: row['Sales Ledger Name'] || row['Sales Ledger'] || row['Ledger Name'] || '',
    vch_type: row['Vch Type'] || row['Voucher Type'] || '',
    voucher_reference: row['Voucher Reference'] || row['Voucher Ref'] || '',
    invoice_value: parseNumber(row['Invoice Value'] || row['Total'] || row['Amount'] || row['Bill Amount'] || 0, 0),
    taxable_value: parseNumber(row['Taxable Value'] || row['Taxable Amount'] || row['Base Amount'] || 0, 0),
    igst: parseNumber(row['IGST'] || row['Integrated Tax'] || 0, 0),
    cgst: parseNumber(row['CGST'] || row['Central Tax'] || 0, 0),
    sgst: parseNumber(row['SGST'] || row['State Tax'] || row['UTGST'] || 0, 0),
    cess: parseNumber(row['Cess'] || 0, 0),
    rate: parseNumber(row['Rate'] || row['Tax Rate'] || row['GST Rate'] || 0, 0),
    hsn_code: row['HSN Code'] || row['HSN'] || row['SAC'] || '',
    description: row['Description'] || row['Particulars'] || row['Item'] || '',
  }));
};

// Helper to normalize purchase data
const normalizePurchaseData = (data) => {
  return data.map((row) => ({
    invoice_number: row['Invoice Number'] || row['Invoice No'] || row['Inv No'] || row['Bill No'] || '',
    invoice_date: parseDateValue(row['Invoice Date'] || row['Date'] || row['Bill Date'] || ''),
    supplier_name: row['Supplier Name'] || row['Party Name'] || row['Vendor Name'] || row['Name'] || '',
    supplier_gstin: row['Supplier GSTIN'] || row['GSTIN'] || row['Vendor GSTIN'] || '',
    book_voucher_number: row['Book Voucher Number'] || row['Book Voucher No'] || row['Voucher Number'] || row['Voucher No'] || '',
    book_voucher_date: parseDateValue(
      row['Book Voucher Date'] ||
      row['Voucher Date'] ||
      row['Book Date'] ||
      row['Posting Date'] ||
      ''
    ),
    voucher_type: row['Voucher Type'] || row['Vch Type'] || row['Vch'] || '',
    ledger_name: row['Ledger Name'] || row['Ledger'] || row['Account Name'] || '',
    expense_category: row['Expense Category'] || row['Expense'] || row['Category'] || '',
    place_of_supply: row['Place of Supply'] || row['POS'] || row['State'] || '',
    reverse_charge: normalizeYesNo(
      row['Reverse Charge - Yes/No'] ||
      row['Reverse Charge (Yes/No)'] ||
      row['Reverse Charge'] ||
      row['Reverse Charge Applicable']
    ),
    applicable_tax_rate_pct: (() => {
      const v =
        row['Applicable % of Tax Rate (only for leasing business)'] ||
        row['Applicable % of Tax Rate'] ||
        row['Applicable Tax Rate %'] ||
        row['Applicable % Tax Rate'];
      return parseNumber(v, null);
    })(),
    note_type: row['Note Type'] || row['Note type'] || '',
    other_amount: parseNumber(row['Other Amount'] || row['Other Amounts'] || 0, 0),
    boe_date: parseDateValue(row['BOE Date'] || row['Bill of Entry Date'] || ''),
    boe_number: row['BOE Number'] || row['BOE No'] || row['Bill of Entry Number'] || row['Bill of Entry No'] || '',
    invoice_value: parseNumber(row['Total Invoice Value'] || row['Invoice Value'] || row['Total'] || row['Amount'] || row['Bill Amount'] || 0, 0),
    taxable_value: parseNumber(row['Taxable Value'] || row['Taxable Amount'] || row['Base Amount'] || 0, 0),
    igst: parseNumber(row['IGST'] || row['Integrated Tax'] || 0, 0),
    cgst: parseNumber(row['CGST'] || row['Central Tax'] || 0, 0),
    sgst: parseNumber(row['SGST'] || row['State Tax'] || row['UTGST'] || 0, 0),
    cess: parseNumber(row['Cess'] || 0, 0),
    rate: parseNumber(row['Rate'] || row['Tax Rate'] || row['GST Rate'] || 0, 0),
    hsn_code: row['HSN Code'] || row['HSN'] || row['SAC'] || '',
    description: row['Description'] || row['Particulars'] || row['Item'] || '',
    itc_eligible: row['ITC Eligible'] !== 'No' && row['ITC Eligible'] !== 'N' && row['ITC Eligible'] !== false,
  }));
};

// ============= SALES ROUTES =============

// Get sales data
router.get('/sales/client/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId, returnPeriod, start_date, end_date } = req.query;

    const dateExpr = 'COALESCE(book_date, invoice_date)';
    let query = `SELECT * FROM books_sales WHERE client_id = $1`;
    const params = [clientId];

    if (financialYearId) {
      params.push(financialYearId);
      query += ` AND financial_year_id = $${params.length}`;
    }

    if (returnPeriod) {
      params.push(returnPeriod);
      query += ` AND return_period = $${params.length}`;
    }

    if (start_date) {
      params.push(start_date);
      query += ` AND ${dateExpr} >= $${params.length}`;
    }

    if (end_date) {
      params.push(end_date);
      query += ` AND ${dateExpr} <= $${params.length}`;
    }

    query += ` ORDER BY ${dateExpr} DESC NULLS LAST`;

    // Summary - build same WHERE clause
    let summaryQuery = `SELECT 
        COUNT(*) as total_invoices,
        SUM(taxable_value) as total_taxable,
        SUM(igst) as total_igst,
        SUM(cgst) as total_cgst,
        SUM(sgst) as total_sgst,
        SUM(cess) as total_cess,
        SUM(invoice_value) as total_value
       FROM books_sales WHERE client_id = $1`;
    const summaryParams = [clientId];
    
    if (financialYearId) {
      summaryParams.push(financialYearId);
      summaryQuery += ` AND financial_year_id = $${summaryParams.length}`;
    }
    
    if (returnPeriod) {
      summaryParams.push(returnPeriod);
      summaryQuery += ` AND return_period = $${summaryParams.length}`;
    }

    if (start_date) {
      summaryParams.push(start_date);
      summaryQuery += ` AND ${dateExpr} >= $${summaryParams.length}`;
    }

    if (end_date) {
      summaryParams.push(end_date);
      summaryQuery += ` AND ${dateExpr} <= $${summaryParams.length}`;
    }

    // Run data and summary queries in parallel
    const [data, summary] = await Promise.all([
      pool.query(query, params),
      pool.query(summaryQuery, summaryParams)
    ]);

    res.json({
      success: true,
      data: {
        records: data.rows,
        summary: summary.rows[0],
        total: data.rowCount,
      },
    });
  } catch (error) {
    console.error('Get sales error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Import sales data
  router.post('/sales/import', upload.single('file'), async (req, res) => {
    let uploadRecord;
    try {
      const { clientId, financialYearId, returnPeriod, gstinId } = req.body;
    
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'No file uploaded.' });
    }

    if (!clientId) {
      return res.status(400).json({ success: false, message: 'Client ID is required.' });
    }

    uploadRecord = await createUploadRecord({
      clientId,
      financialYearId,
      userId: req.user?.id,
      uploadType: 'books_sales',
      returnPeriod: returnPeriod || null,
      file: req.file,
    });

    const filePath = req.file.path;
    const rawData = parseExcelFile(filePath);
    const salesData = normalizeSalesData(rawData);
    
    const resolvedGstinId = await resolvePrimaryGstinId(clientId, gstinId);
    let importedCount = 0;
    const errors = [];

    for (let i = 0; i < salesData.length; i++) {
      const record = salesData[i];
      if (!record.book_date) {
        errors.push({
          row_number: i + 2,
          field_name: 'Book Date',
          field_value: record.book_date || '',
          error: 'Book Date is required',
        });
        continue;
      }
      const recordReturnPeriod = getReturnPeriodFromDate(record.book_date);
      try {
        await pool.query(
            `INSERT INTO books_sales (
              client_id, financial_year_id, return_period, invoice_number, invoice_date, book_date,
              customer_name, customer_gstin, place_of_supply, reverse_charge, applicable_tax_rate_pct,
              invoice_type, note_type, ecommerce_gstin, other_amount, sales_ledger_name, vch_type, voucher_reference,
              invoice_value, taxable_value, igst, cgst, sgst, cess, rate, hsn_code, description, gstin_id
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28)`,
            [
              clientId, financialYearId, recordReturnPeriod, record.invoice_number, record.invoice_date || null, record.book_date || null,
              record.customer_name, record.customer_gstin, record.place_of_supply, record.reverse_charge, record.applicable_tax_rate_pct,
              record.invoice_type, record.note_type, record.ecommerce_gstin, record.other_amount,
              record.sales_ledger_name, record.vch_type, record.voucher_reference,
              record.invoice_value, record.taxable_value, record.igst, record.cgst, record.sgst, record.cess, record.rate,
              record.hsn_code, record.description, resolvedGstinId,
            ]
          );
        importedCount++;
      } catch (err) {
        errors.push({
          row_number: i + 2,
          field_name: 'Invoice Number',
          field_value: record.invoice_number,
          error: err.message,
        });
      }
    }

    if (uploadRecord?.id) {
      await recordValidationErrors(uploadRecord.id, errors);
      await finalizeUpload(uploadRecord.id, {
        processed: importedCount + errors.length,
        success: importedCount,
        failed: errors.length,
        errorMessage: errors[0]?.error || null,
        returnPeriod,
      });
    }

    res.json({
      success: true,
      message: `Imported ${importedCount} sales records.`,
      data: { imported: importedCount, errors: errors.length, errorDetails: errors.slice(0, 10) },
    });
  } catch (error) {
    if (uploadRecord?.id) {
      try {
        await finalizeUpload(uploadRecord.id, {
          status: 'error',
          processed: 0,
          success: 0,
          failed: 1,
          errorMessage: error.message,
        });
      } catch (finalizeErr) {
        console.error('Finalize upload error:', finalizeErr);
      }
    }
    console.error('Import sales error:', error);
    res.status(500).json({ success: false, message: 'Server error during import.' });
  }
});

// Add single sale record
router.post('/sales', async (req, res) => {
  try {
    const data = req.body;

    if (!data.client_id || !data.invoice_number) {
      return res.status(400).json({ success: false, message: 'Client ID and Invoice Number are required.' });
    }

    if (!data.book_date) {
      return res.status(400).json({ success: false, message: 'Book Date is required.' });
    }

    const recordReturnPeriod = getReturnPeriodFromDate(data.book_date);
    const result = await pool.query(
      `INSERT INTO books_sales (
          client_id, financial_year_id, return_period, invoice_number, invoice_date, book_date,
          customer_name, customer_gstin, place_of_supply, reverse_charge, applicable_tax_rate_pct,
          invoice_type, note_type, ecommerce_gstin, other_amount, sales_ledger_name, vch_type, voucher_reference,
          invoice_value, taxable_value, igst, cgst, sgst, cess, rate, hsn_code, description, gstin_id
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28)
        RETURNING *`,
        [
          data.client_id, data.financial_year_id, recordReturnPeriod, data.invoice_number, data.invoice_date || null, data.book_date || null,
          data.customer_name, data.customer_gstin, data.place_of_supply, data.reverse_charge || null, data.applicable_tax_rate_pct || null,
          data.invoice_type || null, data.note_type || null, data.ecommerce_gstin || null, data.other_amount || 0,
          data.sales_ledger_name || null, data.vch_type || null, data.voucher_reference || null,
          data.invoice_value || 0, data.taxable_value || 0, data.igst || 0, data.cgst || 0, data.sgst || 0, data.cess || 0,
          data.rate || 0, data.hsn_code, data.description,
          data.gstin_id || data.gstinId || null,
        ]
      );

    res.status(201).json({
      success: true,
      message: 'Sales record added.',
      data: { record: result.rows[0] },
    });
  } catch (error) {
    console.error('Add sales error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Update sale record
router.put('/sales/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const data = req.body;

    if (data.book_date === null || data.book_date === '') {
      return res.status(400).json({ success: false, message: 'Book Date is required.' });
    }
    const nextReturnPeriod = data.book_date ? getReturnPeriodFromDate(data.book_date) : null;
    const result = await pool.query(
      `UPDATE books_sales SET
        invoice_number = COALESCE($1, invoice_number),
        invoice_date = COALESCE($2, invoice_date),
        book_date = COALESCE($3, book_date),
        return_period = COALESCE($4, return_period),
        customer_name = COALESCE($5, customer_name),
        customer_gstin = COALESCE($6, customer_gstin),
        place_of_supply = COALESCE($7, place_of_supply),
        reverse_charge = COALESCE($8, reverse_charge),
        applicable_tax_rate_pct = COALESCE($9, applicable_tax_rate_pct),
        invoice_type = COALESCE($10, invoice_type),
        note_type = COALESCE($11, note_type),
        ecommerce_gstin = COALESCE($12, ecommerce_gstin),
        other_amount = COALESCE($13, other_amount),
        sales_ledger_name = COALESCE($14, sales_ledger_name),
        vch_type = COALESCE($15, vch_type),
        voucher_reference = COALESCE($16, voucher_reference),
        invoice_value = COALESCE($17, invoice_value),
        taxable_value = COALESCE($18, taxable_value),
        igst = COALESCE($19, igst),
        cgst = COALESCE($20, cgst),
        sgst = COALESCE($21, sgst),
        cess = COALESCE($22, cess),
        rate = COALESCE($23, rate),
        hsn_code = COALESCE($24, hsn_code),
        description = COALESCE($25, description)
      WHERE id = $26 RETURNING *`,
      [
        data.invoice_number, data.invoice_date, data.book_date, nextReturnPeriod,
        data.customer_name, data.customer_gstin, data.place_of_supply, data.reverse_charge,
        data.applicable_tax_rate_pct, data.invoice_type, data.note_type, data.ecommerce_gstin,
        data.other_amount, data.sales_ledger_name, data.vch_type, data.voucher_reference,
        data.invoice_value, data.taxable_value, data.igst, data.cgst, data.sgst, data.cess,
        data.rate, data.hsn_code, data.description, id,
      ]
    );

    res.json({
      success: true,
      message: 'Sales record updated.',
      data: { record: result.rows[0] },
    });
  } catch (error) {
    console.error('Update sales error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Delete sale record
router.delete('/sales/:id', async (req, res) => {
  try {
    const { id } = req.params;
    await pool.query('DELETE FROM books_sales WHERE id = $1', [id]);
    res.json({ success: true, message: 'Sales record deleted.' });
  } catch (error) {
    console.error('Delete sales error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Delete all sales for a client
router.delete('/sales/client/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    await pool.query('DELETE FROM books_sales WHERE client_id = $1', [clientId]);
    res.json({ success: true, message: 'All sales records deleted.' });
  } catch (error) {
    console.error('Delete all sales error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Delete sales for a specific period
router.delete('/sales/client/:clientId/period/:returnPeriod', async (req, res) => {
  try {
    const { clientId, returnPeriod } = req.params;
    const { financialYearId } = req.query;

    let query = 'DELETE FROM books_sales WHERE client_id = $1 AND return_period = $2';
    const params = [clientId, returnPeriod];

    if (financialYearId) {
      params.push(financialYearId);
      query += ` AND financial_year_id = $${params.length}`;
    }

    await pool.query(query, params);
    res.json({ success: true, message: 'Sales records for the period deleted.' });
  } catch (error) {
    console.error('Delete sales by period error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Delete sales for a date range (uses book_date or invoice_date)
router.delete('/sales/client/:clientId/range', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { start_date, end_date, financialYearId } = req.query;
    if (!start_date || !end_date) {
      return res.status(400).json({ success: false, message: 'start_date and end_date are required' });
    }

    const dateExpr = 'COALESCE(book_date, invoice_date)';
    let query = `DELETE FROM books_sales WHERE client_id = $1 AND ${dateExpr} BETWEEN $2 AND $3`;
    const params = [clientId, start_date, end_date];

    if (financialYearId) {
      params.push(financialYearId);
      query += ` AND financial_year_id = $${params.length}`;
    }

    await pool.query(query, params);
    res.json({ success: true, message: 'Sales records for the range deleted.' });
  } catch (error) {
    console.error('Delete sales by range error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// ============= PURCHASES ROUTES =============

// Get purchases data
router.get('/purchases/client/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId, returnPeriod, start_date, end_date } = req.query;

    const dateExpr = 'COALESCE(book_voucher_date, invoice_date)';
    let query = `SELECT * FROM books_purchases WHERE client_id = $1`;
    const params = [clientId];

    if (financialYearId) {
      params.push(financialYearId);
      query += ` AND financial_year_id = $${params.length}`;
    }

    if (returnPeriod) {
      params.push(returnPeriod);
      query += ` AND return_period = $${params.length}`;
    }

    if (start_date) {
      params.push(start_date);
      query += ` AND ${dateExpr} >= $${params.length}`;
    }

    if (end_date) {
      params.push(end_date);
      query += ` AND ${dateExpr} <= $${params.length}`;
    }

    query += ` ORDER BY ${dateExpr} DESC NULLS LAST`;

    const data = await pool.query(query, params);

    // Summary - build same WHERE clause
    let summaryQuery = `SELECT 
        COUNT(*) as total_invoices,
        SUM(taxable_value) as total_taxable,
        SUM(igst) as total_igst,
        SUM(cgst) as total_cgst,
        SUM(sgst) as total_sgst,
        SUM(cess) as total_cess,
        SUM(invoice_value) as total_value,
        SUM(CASE WHEN itc_eligible THEN igst + cgst + sgst + cess ELSE 0 END) as eligible_itc
       FROM books_purchases WHERE client_id = $1`;
    const summaryParams = [clientId];
    
    if (financialYearId) {
      summaryParams.push(financialYearId);
      summaryQuery += ` AND financial_year_id = $${summaryParams.length}`;
    }
    
    if (returnPeriod) {
      summaryParams.push(returnPeriod);
      summaryQuery += ` AND return_period = $${summaryParams.length}`;
    }

    if (start_date) {
      summaryParams.push(start_date);
      summaryQuery += ` AND ${dateExpr} >= $${summaryParams.length}`;
    }

    if (end_date) {
      summaryParams.push(end_date);
      summaryQuery += ` AND ${dateExpr} <= $${summaryParams.length}`;
    }

    const summary = await pool.query(summaryQuery, summaryParams);

    res.json({
      success: true,
      data: {
        records: data.rows,
        summary: summary.rows[0],
        total: data.rowCount,
      },
    });
  } catch (error) {
    console.error('Get purchases error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Import purchases data
  router.post('/purchases/import', upload.single('file'), async (req, res) => {
    let uploadRecord;
    try {
      const { clientId, financialYearId, returnPeriod, gstinId } = req.body;
    
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'No file uploaded.' });
    }

    if (!clientId) {
      return res.status(400).json({ success: false, message: 'Client ID is required.' });
    }

    uploadRecord = await createUploadRecord({
      clientId,
      financialYearId,
      userId: req.user?.id,
      uploadType: 'books_purchases',
      returnPeriod: returnPeriod || null,
      file: req.file,
    });

    const filePath = req.file.path;
    const rawData = parseExcelFile(filePath);
    const purchaseData = normalizePurchaseData(rawData);
    
    const resolvedGstinId = await resolvePrimaryGstinId(clientId, gstinId);
    let importedCount = 0;
    const errors = [];

    for (let i = 0; i < purchaseData.length; i++) {
      const record = purchaseData[i];
      if (!record.book_voucher_date) {
        errors.push({
          row_number: i + 2,
          field_name: 'Book Voucher Date',
          field_value: record.book_voucher_date || '',
          error: 'Book Voucher Date is required',
        });
        continue;
      }
      const recordReturnPeriod = getReturnPeriodFromDate(record.book_voucher_date);
      try {
        await pool.query(
            `INSERT INTO books_purchases (
              client_id, financial_year_id, return_period, invoice_number, invoice_date,
              supplier_name, supplier_gstin, book_voucher_number, book_voucher_date, voucher_type,
              ledger_name, expense_category, place_of_supply, reverse_charge, applicable_tax_rate_pct,
              note_type, other_amount, boe_date, boe_number, invoice_value,
              taxable_value, igst, cgst, sgst, cess, rate, hsn_code, description, itc_eligible, gstin_id
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29, $30)`,
            [
              clientId, financialYearId, recordReturnPeriod, record.invoice_number, record.invoice_date || null,
              record.supplier_name, record.supplier_gstin, record.book_voucher_number, record.book_voucher_date || null,
              record.voucher_type, record.ledger_name, record.expense_category, record.place_of_supply,
              record.reverse_charge, record.applicable_tax_rate_pct, record.note_type, record.other_amount,
              record.boe_date || null, record.boe_number, record.invoice_value, record.taxable_value, record.igst,
              record.cgst, record.sgst, record.cess, record.rate, record.hsn_code, record.description, record.itc_eligible,
              resolvedGstinId,
            ]
          );
        importedCount++;
      } catch (err) {
        errors.push({
          row_number: i + 2,
          field_name: 'Invoice Number',
          field_value: record.invoice_number,
          error: err.message,
        });
      }
    }

    if (uploadRecord?.id) {
      await recordValidationErrors(uploadRecord.id, errors);
      await finalizeUpload(uploadRecord.id, {
        processed: importedCount + errors.length,
        success: importedCount,
        failed: errors.length,
        errorMessage: errors[0]?.error || null,
        returnPeriod,
      });
    }

    res.json({
      success: true,
      message: `Imported ${importedCount} purchase records.`,
      data: { imported: importedCount, errors: errors.length, errorDetails: errors.slice(0, 10) },
    });
  } catch (error) {
    if (uploadRecord?.id) {
      try {
        await finalizeUpload(uploadRecord.id, {
          status: 'error',
          processed: 0,
          success: 0,
          failed: 1,
          errorMessage: error.message,
        });
      } catch (finalizeErr) {
        console.error('Finalize upload error:', finalizeErr);
      }
    }
    console.error('Import purchases error:', error);
    res.status(500).json({ success: false, message: 'Server error during import.' });
  }
});

// Add single purchase record
router.post('/purchases', async (req, res) => {
  try {
    const data = req.body;

    if (!data.client_id || !data.invoice_number) {
      return res.status(400).json({ success: false, message: 'Client ID and Invoice Number are required.' });
    }

    if (!data.book_voucher_date) {
      return res.status(400).json({ success: false, message: 'Book Voucher Date is required.' });
    }

    const recordReturnPeriod = getReturnPeriodFromDate(data.book_voucher_date);
    const result = await pool.query(
      `INSERT INTO books_purchases (
          client_id, financial_year_id, return_period, invoice_number, invoice_date,
          supplier_name, supplier_gstin, book_voucher_number, book_voucher_date, voucher_type,
          ledger_name, expense_category, place_of_supply, reverse_charge, applicable_tax_rate_pct,
          note_type, other_amount, boe_date, boe_number, invoice_value,
          taxable_value, igst, cgst, sgst, cess, rate, hsn_code, description, itc_eligible, gstin_id
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29, $30)
        RETURNING *`,
        [
          data.client_id, data.financial_year_id, recordReturnPeriod, data.invoice_number, data.invoice_date || null,
          data.supplier_name, data.supplier_gstin, data.book_voucher_number || null, data.book_voucher_date || null,
          data.voucher_type || null, data.ledger_name, data.expense_category, data.place_of_supply,
          data.reverse_charge || null, data.applicable_tax_rate_pct || null, data.note_type || null,
          data.other_amount || 0, data.boe_date || null, data.boe_number || null,
          data.invoice_value || 0, data.taxable_value || 0, data.igst || 0, data.cgst || 0, data.sgst || 0,
          data.cess || 0, data.rate || 0, data.hsn_code, data.description, data.itc_eligible !== false,
          data.gstin_id || data.gstinId || null,
        ]
      );

    res.status(201).json({
      success: true,
      message: 'Purchase record added.',
      data: { record: result.rows[0] },
    });
  } catch (error) {
    console.error('Add purchase error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Update purchase record
router.put('/purchases/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const data = req.body;

    if (data.book_voucher_date === null || data.book_voucher_date === '') {
      return res.status(400).json({ success: false, message: 'Book Voucher Date is required.' });
    }
    const nextReturnPeriod = data.book_voucher_date ? getReturnPeriodFromDate(data.book_voucher_date) : null;
    const result = await pool.query(
      `UPDATE books_purchases SET
        invoice_number = COALESCE($1, invoice_number),
        invoice_date = COALESCE($2, invoice_date),
        return_period = COALESCE($3, return_period),
        supplier_name = COALESCE($4, supplier_name),
        supplier_gstin = COALESCE($5, supplier_gstin),
        book_voucher_number = COALESCE($6, book_voucher_number),
        book_voucher_date = COALESCE($7, book_voucher_date),
        voucher_type = COALESCE($8, voucher_type),
        ledger_name = COALESCE($9, ledger_name),
        expense_category = COALESCE($10, expense_category),
        place_of_supply = COALESCE($11, place_of_supply),
        reverse_charge = COALESCE($12, reverse_charge),
        applicable_tax_rate_pct = COALESCE($13, applicable_tax_rate_pct),
        note_type = COALESCE($14, note_type),
        other_amount = COALESCE($15, other_amount),
        boe_date = COALESCE($16, boe_date),
        boe_number = COALESCE($17, boe_number),
        invoice_value = COALESCE($18, invoice_value),
        taxable_value = COALESCE($19, taxable_value),
        igst = COALESCE($20, igst),
        cgst = COALESCE($21, cgst),
        sgst = COALESCE($22, sgst),
        cess = COALESCE($23, cess),
        rate = COALESCE($24, rate),
        hsn_code = COALESCE($25, hsn_code),
        description = COALESCE($26, description),
        itc_eligible = COALESCE($27, itc_eligible)
      WHERE id = $28 RETURNING *`,
      [
        data.invoice_number, data.invoice_date, nextReturnPeriod, data.supplier_name,
        data.supplier_gstin, data.book_voucher_number, data.book_voucher_date, data.voucher_type,
        data.ledger_name, data.expense_category, data.place_of_supply, data.reverse_charge,
        data.applicable_tax_rate_pct, data.note_type, data.other_amount, data.boe_date, data.boe_number,
        data.invoice_value, data.taxable_value, data.igst, data.cgst, data.sgst, data.cess, data.rate,
        data.hsn_code, data.description, data.itc_eligible, id,
      ]
    );

    res.json({
      success: true,
      message: 'Purchase record updated.',
      data: { record: result.rows[0] },
    });
  } catch (error) {
    console.error('Update purchase error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Delete purchase record
router.delete('/purchases/:id', async (req, res) => {
  try {
    const { id } = req.params;
    await pool.query('DELETE FROM books_purchases WHERE id = $1', [id]);
    res.json({ success: true, message: 'Purchase record deleted.' });
  } catch (error) {
    console.error('Delete purchase error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Delete all purchases for a client
router.delete('/purchases/client/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    await pool.query('DELETE FROM books_purchases WHERE client_id = $1', [clientId]);
    res.json({ success: true, message: 'All purchase records deleted.' });
  } catch (error) {
    console.error('Delete all purchases error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Delete purchases for a specific period
router.delete('/purchases/client/:clientId/period/:returnPeriod', async (req, res) => {
  try {
    const { clientId, returnPeriod } = req.params;
    const { financialYearId } = req.query;

    let query = 'DELETE FROM books_purchases WHERE client_id = $1 AND return_period = $2';
    const params = [clientId, returnPeriod];

    if (financialYearId) {
      params.push(financialYearId);
      query += ` AND financial_year_id = $${params.length}`;
    }

    await pool.query(query, params);
    res.json({ success: true, message: 'Purchase records for the period deleted.' });
  } catch (error) {
    console.error('Delete purchases by period error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Delete purchases for a date range (uses book_voucher_date or invoice_date)
router.delete('/purchases/client/:clientId/range', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { start_date, end_date, financialYearId } = req.query;
    if (!start_date || !end_date) {
      return res.status(400).json({ success: false, message: 'start_date and end_date are required' });
    }

    const dateExpr = 'COALESCE(book_voucher_date, invoice_date)';
    let query = `DELETE FROM books_purchases WHERE client_id = $1 AND ${dateExpr} BETWEEN $2 AND $3`;
    const params = [clientId, start_date, end_date];

    if (financialYearId) {
      params.push(financialYearId);
      query += ` AND financial_year_id = $${params.length}`;
    }

    await pool.query(query, params);
    res.json({ success: true, message: 'Purchase records for the range deleted.' });
  } catch (error) {
    console.error('Delete purchases by range error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

module.exports = router;

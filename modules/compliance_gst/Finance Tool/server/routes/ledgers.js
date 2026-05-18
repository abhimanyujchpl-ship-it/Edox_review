const express = require('express');
const router = express.Router();
const pool = require('../config/database');
const { ensureLedgersSchema } = require('../utils/ensureLedgersSchema');
const authMiddleware = require('../middleware/auth');
const { userHasClientAccess, gatewayHasClientAccess } = require('../middleware/clientAccess');
const multer = require('multer');
const path = require('path');
const fs = require('fs').promises;
const XLSX = require('xlsx');
const { Readable } = require('stream');

const isCompactResponse = (req) => String(req.query.compact || '').toLowerCase() === 'true';

// File upload configuration
const upload = multer({ dest: 'uploads/' });

// Ensure schema on startup
ensureLedgersSchema().catch(console.error);

router.use(authMiddleware);

const ALLOWED_LEDGER_TABLES = new Set(['credit_ledger', 'cash_ledger', 'liability_ledger']);
const ALLOWED_LEDGER_TYPES = new Set(['credit', 'cash', 'liability']);

function toPositiveInt(value) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function isIsoDate(value) {
  if (!value) return true;
  return /^\d{4}-\d{2}-\d{2}$/.test(String(value).trim());
}

function normalizeReturnPeriod(value) {
  if (!value) return null;
  const raw = String(value).trim().toUpperCase();
  if (!raw) return null;
  const digits = raw.replace(/[^0-9]/g, '');
  if (/^\d{6}$/.test(digits)) return digits;

  const monthMap = {
    JAN: '01',
    FEB: '02',
    MAR: '03',
    APR: '04',
    MAY: '05',
    JUN: '06',
    JUL: '07',
    AUG: '08',
    SEP: '09',
    OCT: '10',
    NOV: '11',
    DEC: '12',
  };

  const monYY = /^([A-Z]{3})[-\s]?(\d{2,4})$/.exec(raw);
  if (!monYY) return null;
  const mm = monthMap[monYY[1]];
  if (!mm) return null;
  const yyRaw = monYY[2];
  const yyyy = yyRaw.length === 2 ? `20${yyRaw}` : yyRaw;
  return `${mm}${yyyy}`;
}

function toLedgerPeriodExpression(columnRef) {
  return `(
    CASE
      WHEN ${columnRef} IS NULL OR TRIM(${columnRef}) = '' THEN NULL
      WHEN REGEXP_REPLACE(${columnRef}, '[^0-9]', '', 'g') ~ '^\\d{6}$'
        THEN REGEXP_REPLACE(${columnRef}, '[^0-9]', '', 'g')
      WHEN UPPER(${columnRef}) ~ '^[A-Z]{3}[- ]?\\d{2}$'
        THEN TO_CHAR(TO_DATE(REPLACE(UPPER(${columnRef}), ' ', '-'), 'MON-YY'), 'MMYYYY')
      WHEN UPPER(${columnRef}) ~ '^[A-Z]{3}[- ]?\\d{4}$'
        THEN TO_CHAR(TO_DATE(REPLACE(UPPER(${columnRef}), ' ', '-'), 'MON-YYYY'), 'MMYYYY')
      ELSE NULL
    END
  )`;
}

function buildLedgerFilters({ returnPeriod, startDate, endDate }, params, { periodColumnRef, dateExpr }) {
  let sql = '';
  const normalizedPeriod = normalizeReturnPeriod(returnPeriod);
  if (normalizedPeriod) {
    params.push(normalizedPeriod);
    sql += ` AND ${toLedgerPeriodExpression(periodColumnRef)} = $${params.length}`;
  }
  if (startDate) {
    params.push(startDate);
    sql += ` AND ${dateExpr} >= $${params.length}::date`;
  }
  if (endDate) {
    params.push(endDate);
    sql += ` AND ${dateExpr} <= $${params.length}::date`;
  }
  return sql;
}

function toCsvCell(value) {
  if (value === null || value === undefined) return '';
  const text = String(value);
  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function toCsv(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return '';
  const columns = Array.from(
    rows.reduce((set, row) => {
      Object.keys(row || {}).forEach((key) => set.add(key));
      return set;
    }, new Set())
  );
  const header = columns.join(',');
  const body = rows
    .map((row) => columns.map((column) => toCsvCell(row?.[column])).join(','))
    .join('\n');
  return `${header}\n${body}`;
}

function rowsToXlsxBuffer(rows, sheetName = 'Sheet1') {
  const workbook = XLSX.utils.book_new();
  const sheet = XLSX.utils.json_to_sheet(Array.isArray(rows) ? rows : []);
  XLSX.utils.book_append_sheet(workbook, sheet, sheetName);
  return XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
}

async function hasClientAccess(req, clientId) {
  if (req.trustedGateway) {
    return gatewayHasClientAccess(clientId, req.platformContext || null);
  }
  const userId = toPositiveInt(req.user?.id);
  if (!userId) return false;
  return userHasClientAccess(clientId, userId);
}

async function assertClientAccess(req, res, clientIdRaw) {
  const clientId = toPositiveInt(clientIdRaw);
  if (!clientId) {
    res.status(400).json({ error: 'Valid clientId is required.' });
    return null;
  }
  const allowed = await hasClientAccess(req, clientId);
  if (!allowed) {
    res.status(403).json({ error: 'Access denied.' });
    return null;
  }
  return clientId;
}

async function assertLedgerRecordAccess(req, res, tableName, rowIdRaw) {
  if (!ALLOWED_LEDGER_TABLES.has(tableName)) {
    res.status(500).json({ error: 'Invalid ledger table access.' });
    return false;
  }
  const rowId = toPositiveInt(rowIdRaw);
  if (!rowId) {
    res.status(400).json({ error: 'Valid record id is required.' });
    return false;
  }
  const ownerResult = await pool.query(`SELECT client_id FROM ${tableName} WHERE id = $1`, [rowId]);
  if (ownerResult.rows.length === 0) {
    res.status(404).json({ error: 'Record not found' });
    return false;
  }
  const ownerClientId = toPositiveInt(ownerResult.rows[0].client_id);
  if (!ownerClientId) {
    res.status(400).json({ error: 'Invalid record scope.' });
    return false;
  }
  const allowed = await hasClientAccess(req, ownerClientId);
  if (!allowed) {
    res.status(403).json({ error: 'Access denied.' });
    return false;
  }
  return true;
}

function getLedgerConfig(ledgerType) {
  if (ledgerType === 'credit') {
    return {
      tableName: 'credit_ledger',
      periodColumnRef: 'tax_period',
      dateExpr: `COALESCE(date, TO_DATE(${toLedgerPeriodExpression('tax_period')}, 'MMYYYY'))`,
      orderBy: 'date ASC NULLS LAST, sr_no ASC NULLS LAST, id ASC',
    };
  }
  if (ledgerType === 'cash') {
    return {
      tableName: 'cash_ledger',
      periodColumnRef: 'tax_period',
      dateExpr: `COALESCE(reporting_date, date_of_deposit, TO_DATE(${toLedgerPeriodExpression('tax_period')}, 'MMYYYY'))`,
      orderBy: 'date_of_deposit ASC NULLS LAST, sr_no ASC NULLS LAST, id ASC',
    };
  }
  if (ledgerType === 'liability') {
    return {
      tableName: 'liability_ledger',
      periodColumnRef: 'tax_period',
      dateExpr: `TO_DATE(${toLedgerPeriodExpression('tax_period')}, 'MMYYYY')`,
      orderBy: 'tax_period ASC NULLS LAST, id ASC',
    };
  }
  return null;
}

/**
 * GET /api/ledgers/:ledgerType/export/:clientId/:financialYearId
 * Export filtered ledger rows as CSV
 */
router.get('/:ledgerType/export/:clientId/:financialYearId', async (req, res) => {
  try {
    const { ledgerType, clientId, financialYearId } = req.params;
    if (!ALLOWED_LEDGER_TYPES.has(ledgerType)) {
      return res.status(400).json({ error: 'Invalid ledger type.' });
    }
    const allowedClientId = await assertClientAccess(req, res, clientId);
    if (!allowedClientId) return;
    const financialYearIdInt = toPositiveInt(financialYearId);
    if (!financialYearIdInt) {
      return res.status(400).json({ error: 'Valid financialYearId is required.' });
    }
    const returnPeriod = String(req.query.returnPeriod || '').trim();
    const startDate = String(req.query.start_date || '').trim();
    const endDate = String(req.query.end_date || '').trim();
    if (!isIsoDate(startDate) || !isIsoDate(endDate)) {
      return res.status(400).json({ error: 'Invalid date format. Use YYYY-MM-DD.' });
    }

    const config = getLedgerConfig(ledgerType);
    if (!config) {
      return res.status(400).json({ error: 'Invalid ledger type.' });
    }

    const params = [allowedClientId, financialYearIdInt];
    const filterSql = buildLedgerFilters(
      { returnPeriod, startDate, endDate },
      params,
      { periodColumnRef: config.periodColumnRef, dateExpr: config.dateExpr }
    );

    const result = await pool.query(
      `SELECT * FROM ${config.tableName}
       WHERE client_id = $1
         AND financial_year_id = $2${filterSql}
       ORDER BY ${config.orderBy}`,
      params
    );

    const format = String(req.query.format || 'csv').trim().toLowerCase();
    if (format !== 'csv' && format !== 'xlsx') {
      return res.status(400).json({ error: 'Unsupported export format. Use csv or xlsx.' });
    }

    const safePeriod = normalizeReturnPeriod(returnPeriod) || 'all';
    const filename = `ledger_${ledgerType}_fy${financialYearIdInt}_${safePeriod}.${format}`;
    if (format === 'xlsx') {
      const buffer = rowsToXlsxBuffer(result.rows || [], `${ledgerType}_ledger`);
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      return res.send(buffer);
    }

    const csv = toCsv(result.rows || []);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(csv);
  } catch (error) {
    console.error('Ledger export error:', error);
    return res.status(500).json({ error: 'Failed to export ledger data.' });
  }
});

// ============== CREDIT LEDGER ==============

/**
 * GET /api/ledgers/credit/:clientId/:financialYearId
 * Get all credit ledger records
 */
router.get('/credit/:clientId/:financialYearId', async (req, res) => {
  try {
    const { clientId, financialYearId } = req.params;
    const allowedClientId = await assertClientAccess(req, res, clientId);
    if (!allowedClientId) return;
    const returnPeriod = String(req.query.returnPeriod || '').trim();
    const startDate = String(req.query.start_date || '').trim();
    const endDate = String(req.query.end_date || '').trim();
    if (!isIsoDate(startDate) || !isIsoDate(endDate)) {
      return res.status(400).json({ error: 'Invalid date format. Use YYYY-MM-DD.' });
    }

    const financialYearIdInt = toPositiveInt(financialYearId);
    if (!financialYearIdInt) {
      return res.status(400).json({ error: 'Valid financialYearId is required.' });
    }

    const params = [allowedClientId, financialYearIdInt];
    const filterSql = buildLedgerFilters(
      { returnPeriod, startDate, endDate },
      params,
      {
        periodColumnRef: 'tax_period',
        dateExpr: `COALESCE(date, TO_DATE(${toLedgerPeriodExpression('tax_period')}, 'MMYYYY'))`,
      }
    );
    const selectColumns = isCompactResponse(req)
      ? `
          id, sr_no, date, reference_no, tax_period, description, transaction_type,
          credit_igst, credit_cgst, credit_sgst, credit_cess, credit_total,
          balance_igst, balance_cgst, balance_sgst, balance_cess, balance_total,
          is_frozen
        `
      : '*';

    const result = await pool.query(
      `SELECT ${selectColumns} FROM credit_ledger
       WHERE client_id = $1
          AND financial_year_id = $2${filterSql}
       ORDER BY date ASC NULLS LAST, sr_no ASC NULLS LAST, id ASC`,
      params
    );

    // Calculate summary
    const summary = {
      totalRecords: result.rows.length,
      openingBalance: { igst: 0, cgst: 0, sgst: 0, cess: 0, total: 0 },
      closingBalance: { igst: 0, cgst: 0, sgst: 0, cess: 0, total: 0 },
      totalCredit: { igst: 0, cgst: 0, sgst: 0, cess: 0, total: 0 },
      totalDebit: { igst: 0, cgst: 0, sgst: 0, cess: 0, total: 0 },
    };

    result.rows.forEach((row, idx) => {
      if (idx === 0) {
        summary.openingBalance = {
          igst: parseFloat(row.balance_igst || 0) - parseFloat(row.credit_igst || 0),
          cgst: parseFloat(row.balance_cgst || 0) - parseFloat(row.credit_cgst || 0),
          sgst: parseFloat(row.balance_sgst || 0) - parseFloat(row.credit_sgst || 0),
          cess: parseFloat(row.balance_cess || 0) - parseFloat(row.credit_cess || 0),
        };
        summary.openingBalance.total = 
          summary.openingBalance.igst + summary.openingBalance.cgst + 
          summary.openingBalance.sgst + summary.openingBalance.cess;
      }
      
      if (row.transaction_type === 'Credit') {
        summary.totalCredit.igst += parseFloat(row.credit_igst || 0);
        summary.totalCredit.cgst += parseFloat(row.credit_cgst || 0);
        summary.totalCredit.sgst += parseFloat(row.credit_sgst || 0);
        summary.totalCredit.cess += parseFloat(row.credit_cess || 0);
        summary.totalCredit.total += parseFloat(row.credit_total || 0);
      } else if (row.transaction_type === 'Debit') {
        summary.totalDebit.igst += parseFloat(row.credit_igst || 0);
        summary.totalDebit.cgst += parseFloat(row.credit_cgst || 0);
        summary.totalDebit.sgst += parseFloat(row.credit_sgst || 0);
        summary.totalDebit.cess += parseFloat(row.credit_cess || 0);
        summary.totalDebit.total += parseFloat(row.credit_total || 0);
      }
      
      if (idx === result.rows.length - 1) {
        summary.closingBalance = {
          igst: parseFloat(row.balance_igst || 0),
          cgst: parseFloat(row.balance_cgst || 0),
          sgst: parseFloat(row.balance_sgst || 0),
          cess: parseFloat(row.balance_cess || 0),
          total: parseFloat(row.balance_total || 0),
        };
      }
    });

    res.json({ data: result.rows, summary });
  } catch (error) {
    console.error('Error fetching credit ledger:', error);
    res.status(500).json({ error: 'Failed to fetch credit ledger' });
  }
});

/**
 * POST /api/ledgers/credit/import
 * Import credit ledger from CSV
 */
router.post('/credit/import', upload.single('file'), async (req, res) => {
  const client = await pool.connect();
  try {
    const { clientId, financialYearId, gstin } = req.body;
    const allowedClientId = await assertClientAccess(req, res, clientId);
    if (!allowedClientId) return;
    
    if (!req.file) {
      return res.status(400).json({ error: 'No file uploaded' });
    }

    // Create upload record
    const uploadResult = await client.query(
      `INSERT INTO uploads (client_id, financial_year_id, file_type, file_name, upload_type, status)
       VALUES ($1, $2, 'CREDIT_LEDGER', $3, 'CREDIT_LEDGER', 'processing')
       RETURNING id`,
      [allowedClientId, financialYearId, req.file.originalname]
    );
    const uploadId = uploadResult.rows[0].id;

    // Read and parse CSV
    const fileContent = await fs.readFile(req.file.path, 'utf-8');
    const lines = fileContent.split('\n');
    
    // Find header row (contains "Sr.No")
    let headerIndex = -1;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].includes('Sr.No') || lines[i].includes('Sr. No')) {
        headerIndex = i;
        break;
      }
    }

    if (headerIndex === -1) {
      await client.query(
        `UPDATE uploads SET status = 'error', error_message = $1 WHERE id = $2`,
        ['Header row not found in CSV', uploadId]
      );
      await fs.unlink(req.file.path);
      return res.status(400).json({ error: 'Invalid CSV format: Header row not found' });
    }

    // Parse data rows
    const dataLines = lines.slice(headerIndex);
    const records = [];
    
    for (let i = 1; i < dataLines.length; i++) {
      const line = dataLines[i].trim();
      if (!line || line.startsWith('"Opening Balance"') || line.startsWith('Opening Balance')) continue;
      
      const values = parseCSVLine(line);
      if (values.length < 15) continue;
      
      // Parse date (format: DD/MM/YYYY)
      let date = null;
      if (values[1] && values[1].trim() !== '-') {
        const dateParts = values[1].trim().replace(/"/g, '').split('/');
        if (dateParts.length === 3) {
          date = `${dateParts[2]}-${dateParts[1]}-${dateParts[0]}`;
        }
      }
      
      records.push({
        sr_no: parseIntValue(values[0]),
        date,
        reference_no: cleanValue(values[2]),
        tax_period: cleanValue(values[3]),
        description: cleanValue(values[4]),
        transaction_type: cleanValue(values[5]).includes('Credit') ? 'Credit' : 'Debit',
        credit_igst: parseFloatValue(values[6]),
        credit_cgst: parseFloatValue(values[7]),
        credit_sgst: parseFloatValue(values[8]),
        credit_cess: parseFloatValue(values[9]),
        credit_total: parseFloatValue(values[10]),
        balance_igst: parseFloatValue(values[11]),
        balance_cgst: parseFloatValue(values[12]),
        balance_sgst: parseFloatValue(values[13]),
        balance_cess: parseFloatValue(values[14]),
        balance_total: parseFloatValue(values[15]),
      });
    }

    await client.query('BEGIN');

    // Insert records
    for (const record of records) {
      await client.query(
        `INSERT INTO credit_ledger (
          client_id, financial_year_id, upload_id, gstin,
          sr_no, date, reference_no, tax_period, description, transaction_type,
          credit_igst, credit_cgst, credit_sgst, credit_cess, credit_total,
          balance_igst, balance_cgst, balance_sgst, balance_cess, balance_total
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20)`,
        [
          allowedClientId, financialYearId, uploadId, gstin,
          record.sr_no, record.date, record.reference_no, record.tax_period, 
          record.description, record.transaction_type,
          record.credit_igst, record.credit_cgst, record.credit_sgst, record.credit_cess, record.credit_total,
          record.balance_igst, record.balance_cgst, record.balance_sgst, record.balance_cess, record.balance_total
        ]
      );
    }

    await client.query(
      `UPDATE uploads SET status = 'completed', records_processed = $1 WHERE id = $2`,
      [records.length, uploadId]
    );

    await client.query('COMMIT');
    await fs.unlink(req.file.path);

    res.json({ 
      success: true, 
      message: `Successfully imported ${records.length} credit ledger records`,
      recordCount: records.length,
      uploadId
    });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Error importing credit ledger:', error);
    if (req.file) await fs.unlink(req.file.path).catch(() => {});
    res.status(500).json({ error: 'Failed to import credit ledger', details: error.message });
  } finally {
    client.release();
  }
});

/**
 * DELETE /api/ledgers/credit/:clientId/:financialYearId
 * Delete all credit ledger records for a client/FY
 */
router.delete('/credit/:clientId/:financialYearId', async (req, res) => {
  try {
    const { clientId, financialYearId } = req.params;
    const allowedClientId = await assertClientAccess(req, res, clientId);
    if (!allowedClientId) return;
    
    const result = await pool.query(
      `DELETE FROM credit_ledger 
       WHERE client_id = $1 AND financial_year_id = $2 AND is_frozen = FALSE
      RETURNING id`,
      [allowedClientId, financialYearId]
    );

    res.json({ 
      success: true, 
      message: `Deleted ${result.rowCount} credit ledger records`,
      deletedCount: result.rowCount
    });
  } catch (error) {
    console.error('Error deleting credit ledger:', error);
    res.status(500).json({ error: 'Failed to delete credit ledger' });
  }
});

/**
 * PUT /api/ledgers/credit/freeze/:clientId/:financialYearId
 * Freeze all credit ledger records
 */
router.put('/credit/freeze/:clientId/:financialYearId', async (req, res) => {
  try {
    const { clientId, financialYearId } = req.params;
    const allowedClientId = await assertClientAccess(req, res, clientId);
    if (!allowedClientId) return;
    
    const result = await pool.query(
      `UPDATE credit_ledger 
       SET is_frozen = TRUE 
       WHERE client_id = $1 AND financial_year_id = $2`,
      [allowedClientId, financialYearId]
    );

    res.json({ 
      success: true, 
      message: `Froze ${result.rowCount} credit ledger records`,
      frozenCount: result.rowCount
    });
  } catch (error) {
    console.error('Error freezing credit ledger:', error);
    res.status(500).json({ error: 'Failed to freeze credit ledger' });
  }
});

/**
 * PUT /api/ledgers/credit/update/:id
 * Update a credit ledger record (only if not frozen)
 */
router.put('/credit/update/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const hasRowAccess = await assertLedgerRecordAccess(req, res, 'credit_ledger', id);
    if (!hasRowAccess) return;
    const {
      date,
      reference_no,
      tax_period,
      description,
      transaction_type,
      credit_igst,
      credit_cgst,
      credit_sgst,
      credit_cess,
      debit_igst,
      debit_cgst,
      debit_sgst,
      debit_cess,
    } = req.body;

    // Check if record is frozen
    const checkResult = await pool.query(
      'SELECT is_frozen FROM credit_ledger WHERE id = $1',
      [id]
    );

    if (checkResult.rows.length === 0) {
      return res.status(404).json({ error: 'Record not found' });
    }

    if (checkResult.rows[0].is_frozen) {
      return res.status(400).json({ error: 'Cannot edit frozen records' });
    }

    // Calculate totals
    const credit_total = (parseFloat(credit_igst) || 0) + (parseFloat(credit_cgst) || 0) + 
                         (parseFloat(credit_sgst) || 0) + (parseFloat(credit_cess) || 0);
    const debit_total = (parseFloat(debit_igst) || 0) + (parseFloat(debit_cgst) || 0) + 
                        (parseFloat(debit_sgst) || 0) + (parseFloat(debit_cess) || 0);

    const result = await pool.query(
      `UPDATE credit_ledger 
       SET date = $1, reference_no = $2, tax_period = $3, description = $4, 
           transaction_type = $5, credit_igst = $6, credit_cgst = $7, 
           credit_sgst = $8, credit_cess = $9, credit_total = $10,
           debit_igst = $11, debit_cgst = $12, debit_sgst = $13, 
           debit_cess = $14, debit_total = $15
       WHERE id = $16 AND is_frozen = FALSE
       RETURNING *`,
      [
        date, reference_no, tax_period, description, transaction_type,
        credit_igst, credit_cgst, credit_sgst, credit_cess, credit_total,
        debit_igst, debit_cgst, debit_sgst, debit_cess, debit_total,
        id
      ]
    );

    if (result.rows.length === 0) {
      return res.status(400).json({ error: 'Cannot update frozen record' });
    }

    res.json({ 
      success: true, 
      message: 'Credit ledger record updated successfully',
      data: result.rows[0]
    });
  } catch (error) {
    console.error('Error updating credit ledger:', error);
    res.status(500).json({ error: 'Failed to update credit ledger record' });
  }
});

// ============== CASH LEDGER ==============

/**
 * GET /api/ledgers/cash/:clientId/:financialYearId
 * Get all cash ledger records
 */
router.get('/cash/:clientId/:financialYearId', async (req, res) => {
  try {
    const { clientId, financialYearId } = req.params;
    const allowedClientId = await assertClientAccess(req, res, clientId);
    if (!allowedClientId) return;
    const returnPeriod = String(req.query.returnPeriod || '').trim();
    const startDate = String(req.query.start_date || '').trim();
    const endDate = String(req.query.end_date || '').trim();
    if (!isIsoDate(startDate) || !isIsoDate(endDate)) {
      return res.status(400).json({ error: 'Invalid date format. Use YYYY-MM-DD.' });
    }

    const financialYearIdInt = toPositiveInt(financialYearId);
    if (!financialYearIdInt) {
      return res.status(400).json({ error: 'Valid financialYearId is required.' });
    }

    const params = [allowedClientId, financialYearIdInt];
    const filterSql = buildLedgerFilters(
      { returnPeriod, startDate, endDate },
      params,
      {
        periodColumnRef: 'tax_period',
        dateExpr: `COALESCE(reporting_date, date_of_deposit, TO_DATE(${toLedgerPeriodExpression('tax_period')}, 'MMYYYY'))`,
      }
    );
    const selectColumns = isCompactResponse(req)
      ? `
          id, sr_no, date_of_deposit, reference_no, tax_period, description, transaction_type,
          igst_total_debit, cgst_total_debit, sgst_total_debit, cess_total_debit,
          igst_total_debit AS igst_total_deposit,
          cgst_total_debit AS cgst_total_deposit,
          sgst_total_debit AS sgst_total_deposit,
          cess_total_debit AS cess_total_deposit,
          igst_total_balance, cgst_total_balance, sgst_total_balance, cess_total_balance,
          is_frozen
        `
      : '*';

    const result = await pool.query(
      `SELECT ${selectColumns} FROM cash_ledger
       WHERE client_id = $1
          AND financial_year_id = $2${filterSql}
       ORDER BY date_of_deposit ASC NULLS LAST, sr_no ASC NULLS LAST, id ASC`,
      params
    );

    // Calculate summary
    const summary = {
      totalRecords: result.rows.length,
      totalDeposits: { igst: 0, cgst: 0, sgst: 0, cess: 0 },
      totalDebits: { igst: 0, cgst: 0, sgst: 0, cess: 0 },
      closingBalance: { igst: 0, cgst: 0, sgst: 0, cess: 0 },
    };

    result.rows.forEach((row, idx) => {
      if (row.transaction_type === 'Credit') {
        summary.totalDeposits.igst += parseFloat(row.igst_total_debit || 0);
        summary.totalDeposits.cgst += parseFloat(row.cgst_total_debit || 0);
        summary.totalDeposits.sgst += parseFloat(row.sgst_total_debit || 0);
        summary.totalDeposits.cess += parseFloat(row.cess_total_debit || 0);
      } else if (row.transaction_type === 'Debit') {
        summary.totalDebits.igst += parseFloat(row.igst_total_debit || 0);
        summary.totalDebits.cgst += parseFloat(row.cgst_total_debit || 0);
        summary.totalDebits.sgst += parseFloat(row.sgst_total_debit || 0);
        summary.totalDebits.cess += parseFloat(row.cess_total_debit || 0);
      }
      
      if (idx === result.rows.length - 1) {
        summary.closingBalance = {
          igst: parseFloat(row.igst_total_balance || 0),
          cgst: parseFloat(row.cgst_total_balance || 0),
          sgst: parseFloat(row.sgst_total_balance || 0),
          cess: parseFloat(row.cess_total_balance || 0),
        };
      }
    });

    res.json({ data: result.rows, summary });
  } catch (error) {
    console.error('Error fetching cash ledger:', error);
    res.status(500).json({ error: 'Failed to fetch cash ledger' });
  }
});

/**
 * POST /api/ledgers/cash/import
 * Import cash ledger from CSV
 */
router.post('/cash/import', upload.single('file'), async (req, res) => {
  const client = await pool.connect();
  try {
    const { clientId, financialYearId, gstin } = req.body;
    const allowedClientId = await assertClientAccess(req, res, clientId);
    if (!allowedClientId) return;
    
    if (!req.file) {
      return res.status(400).json({ error: 'No file uploaded' });
    }

    // Create upload record
    const uploadResult = await client.query(
      `INSERT INTO uploads (client_id, financial_year_id, file_type, file_name, upload_type, status)
       VALUES ($1, $2, 'CASH_LEDGER', $3, 'CASH_LEDGER', 'processing')
       RETURNING id`,
      [allowedClientId, financialYearId, req.file.originalname]
    );
    const uploadId = uploadResult.rows[0].id;

    // Read and parse CSV
    const fileContent = await fs.readFile(req.file.path, 'utf-8');
    const lines = fileContent.split('\n');
    
    // Find header row (contains "Sr.No")
    let headerIndex = -1;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].includes('Sr.No') || lines[i].includes('Sr. No')) {
        headerIndex = i;
        break;
      }
    }

    if (headerIndex === -1) {
      await client.query(
        `UPDATE uploads SET status = 'error', error_message = $1 WHERE id = $2`,
        ['Header row not found in CSV', uploadId]
      );
      await fs.unlink(req.file.path);
      return res.status(400).json({ error: 'Invalid CSV format: Header row not found' });
    }

    // Parse data rows
    const dataLines = lines.slice(headerIndex);
    const records = [];
    
    for (let i = 1; i < dataLines.length; i++) {
      const line = dataLines[i].trim();
      if (!line || line.startsWith('"Opening Balance"') || line.startsWith('Opening Balance')) continue;
      
      const values = parseCSVLine(line);
      if (values.length < 40) continue;
      
      // Parse date (format: DD/MM/YYYY)
      let date = null;
      if (values[1] && values[1].trim() !== '-') {
        const dateParts = values[1].trim().replace(/"/g, '').split('/');
        if (dateParts.length === 3) {
          date = `${dateParts[2]}-${dateParts[1]}-${dateParts[0]}`;
        }
      }
      
      // Parse time
      let time = null;
      const timeValue = cleanValue(values[2]);
      if (timeValue && timeValue !== '-' && timeValue !== '') {
        time = timeValue;
      }
      
      // Parse reporting date
      let reportingDate = null;
      if (values[3] && values[3].trim() !== '-') {
        const dateParts = values[3].trim().replace(/"/g, '').split('/');
        if (dateParts.length === 3) {
          reportingDate = `${dateParts[2]}-${dateParts[1]}-${dateParts[0]}`;
        }
      }
      
      records.push({
        sr_no: parseIntValue(values[0]),
        date_of_deposit: date,
        time_of_deposit: time,
        reporting_date: reportingDate,
        reference_no: cleanValue(values[4]),
        tax_period: cleanValue(values[5]),
        description: cleanValue(values[6]),
        transaction_type: cleanValue(values[7]).includes('Credit') ? 'Credit' : 'Debit',
        // IGST Debit
        igst_tax_debit: parseFloatValue(values[8]),
        igst_interest_debit: parseFloatValue(values[9]),
        igst_penalty_debit: parseFloatValue(values[10]),
        igst_fee_debit: parseFloatValue(values[11]),
        igst_others_debit: parseFloatValue(values[12]),
        igst_total_debit: parseFloatValue(values[13]),
        // CGST Debit
        cgst_tax_debit: parseFloatValue(values[14]),
        cgst_interest_debit: parseFloatValue(values[15]),
        cgst_penalty_debit: parseFloatValue(values[16]),
        cgst_fee_debit: parseFloatValue(values[17]),
        cgst_others_debit: parseFloatValue(values[18]),
        cgst_total_debit: parseFloatValue(values[19]),
        // SGST Debit
        sgst_tax_debit: parseFloatValue(values[20]),
        sgst_interest_debit: parseFloatValue(values[21]),
        sgst_penalty_debit: parseFloatValue(values[22]),
        sgst_fee_debit: parseFloatValue(values[23]),
        sgst_others_debit: parseFloatValue(values[24]),
        sgst_total_debit: parseFloatValue(values[25]),
        // CESS Debit
        cess_tax_debit: parseFloatValue(values[26]),
        cess_interest_debit: parseFloatValue(values[27]),
        cess_penalty_debit: parseFloatValue(values[28]),
        cess_fee_debit: parseFloatValue(values[29]),
        cess_others_debit: parseFloatValue(values[30]),
        cess_total_debit: parseFloatValue(values[31]),
        // IGST Balance
        igst_tax_balance: parseFloatValue(values[32]),
        igst_interest_balance: parseFloatValue(values[33]),
        igst_penalty_balance: parseFloatValue(values[34]),
        igst_fee_balance: parseFloatValue(values[35]),
        igst_others_balance: parseFloatValue(values[36]),
        igst_total_balance: parseFloatValue(values[37]),
        // CGST Balance
        cgst_tax_balance: parseFloatValue(values[38]),
        cgst_interest_balance: parseFloatValue(values[39]),
        cgst_penalty_balance: parseFloatValue(values[40]),
        cgst_fee_balance: parseFloatValue(values[41]),
        cgst_others_balance: parseFloatValue(values[42]),
        cgst_total_balance: parseFloatValue(values[43]),
        // SGST Balance
        sgst_tax_balance: parseFloatValue(values[44]),
        sgst_interest_balance: parseFloatValue(values[45]),
        sgst_penalty_balance: parseFloatValue(values[46]),
        sgst_fee_balance: parseFloatValue(values[47]),
        sgst_others_balance: parseFloatValue(values[48]),
        sgst_total_balance: parseFloatValue(values[49]),
        // CESS Balance
        cess_tax_balance: parseFloatValue(values[50]),
        cess_interest_balance: parseFloatValue(values[51]),
        cess_penalty_balance: parseFloatValue(values[52]),
        cess_fee_balance: parseFloatValue(values[53]),
        cess_others_balance: parseFloatValue(values[54]),
        cess_total_balance: parseFloatValue(values[55]),
      });
    }

    await client.query('BEGIN');

    // Insert records
    for (const record of records) {
      await client.query(
        `INSERT INTO cash_ledger (
          client_id, financial_year_id, upload_id, gstin,
          sr_no, date_of_deposit, time_of_deposit, reporting_date, reference_no, tax_period, description, transaction_type,
          igst_tax_debit, igst_interest_debit, igst_penalty_debit, igst_fee_debit, igst_others_debit, igst_total_debit,
          cgst_tax_debit, cgst_interest_debit, cgst_penalty_debit, cgst_fee_debit, cgst_others_debit, cgst_total_debit,
          sgst_tax_debit, sgst_interest_debit, sgst_penalty_debit, sgst_fee_debit, sgst_others_debit, sgst_total_debit,
          cess_tax_debit, cess_interest_debit, cess_penalty_debit, cess_fee_debit, cess_others_debit, cess_total_debit,
          igst_tax_balance, igst_interest_balance, igst_penalty_balance, igst_fee_balance, igst_others_balance, igst_total_balance,
          cgst_tax_balance, cgst_interest_balance, cgst_penalty_balance, cgst_fee_balance, cgst_others_balance, cgst_total_balance,
          sgst_tax_balance, sgst_interest_balance, sgst_penalty_balance, sgst_fee_balance, sgst_others_balance, sgst_total_balance,
          cess_tax_balance, cess_interest_balance, cess_penalty_balance, cess_fee_balance, cess_others_balance, cess_total_balance
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29, $30, $31, $32, $33, $34, $35, $36, $37, $38, $39, $40, $41, $42, $43, $44, $45, $46, $47, $48, $49, $50, $51, $52, $53, $54, $55, $56, $57, $58, $59, $60)`,
        [
          allowedClientId, financialYearId, uploadId, gstin,
          record.sr_no, record.date_of_deposit, record.time_of_deposit, record.reporting_date, 
          record.reference_no, record.tax_period, record.description, record.transaction_type,
          record.igst_tax_debit, record.igst_interest_debit, record.igst_penalty_debit, record.igst_fee_debit, record.igst_others_debit, record.igst_total_debit,
          record.cgst_tax_debit, record.cgst_interest_debit, record.cgst_penalty_debit, record.cgst_fee_debit, record.cgst_others_debit, record.cgst_total_debit,
          record.sgst_tax_debit, record.sgst_interest_debit, record.sgst_penalty_debit, record.sgst_fee_debit, record.sgst_others_debit, record.sgst_total_debit,
          record.cess_tax_debit, record.cess_interest_debit, record.cess_penalty_debit, record.cess_fee_debit, record.cess_others_debit, record.cess_total_debit,
          record.igst_tax_balance, record.igst_interest_balance, record.igst_penalty_balance, record.igst_fee_balance, record.igst_others_balance, record.igst_total_balance,
          record.cgst_tax_balance, record.cgst_interest_balance, record.cgst_penalty_balance, record.cgst_fee_balance, record.cgst_others_balance, record.cgst_total_balance,
          record.sgst_tax_balance, record.sgst_interest_balance, record.sgst_penalty_balance, record.sgst_fee_balance, record.sgst_others_balance, record.sgst_total_balance,
          record.cess_tax_balance, record.cess_interest_balance, record.cess_penalty_balance, record.cess_fee_balance, record.cess_others_balance, record.cess_total_balance
        ]
      );
    }

    await client.query(
      `UPDATE uploads SET status = 'completed', records_processed = $1 WHERE id = $2`,
      [records.length, uploadId]
    );

    await client.query('COMMIT');
    await fs.unlink(req.file.path);

    res.json({ 
      success: true, 
      message: `Successfully imported ${records.length} cash ledger records`,
      recordCount: records.length,
      uploadId
    });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Error importing cash ledger:', error);
    if (req.file) await fs.unlink(req.file.path).catch(() => {});
    res.status(500).json({ error: 'Failed to import cash ledger', details: error.message });
  } finally {
    client.release();
  }
});

/**
 * DELETE /api/ledgers/cash/:clientId/:financialYearId
 */
router.delete('/cash/:clientId/:financialYearId', async (req, res) => {
  try {
    const { clientId, financialYearId } = req.params;
    const allowedClientId = await assertClientAccess(req, res, clientId);
    if (!allowedClientId) return;
    
    const result = await pool.query(
      `DELETE FROM cash_ledger 
       WHERE client_id = $1 AND financial_year_id = $2 AND is_frozen = FALSE
      RETURNING id`,
      [allowedClientId, financialYearId]
    );

    res.json({ 
      success: true, 
      message: `Deleted ${result.rowCount} cash ledger records`,
      deletedCount: result.rowCount
    });
  } catch (error) {
    console.error('Error deleting cash ledger:', error);
    res.status(500).json({ error: 'Failed to delete cash ledger' });
  }
});

/**
 * PUT /api/ledgers/cash/freeze/:clientId/:financialYearId
 */
router.put('/cash/freeze/:clientId/:financialYearId', async (req, res) => {
  try {
    const { clientId, financialYearId } = req.params;
    const allowedClientId = await assertClientAccess(req, res, clientId);
    if (!allowedClientId) return;
    
    const result = await pool.query(
      `UPDATE cash_ledger 
       SET is_frozen = TRUE 
       WHERE client_id = $1 AND financial_year_id = $2`,
      [allowedClientId, financialYearId]
    );

    res.json({ 
      success: true, 
      message: `Froze ${result.rowCount} cash ledger records`,
      frozenCount: result.rowCount
    });
  } catch (error) {
    console.error('Error freezing cash ledger:', error);
    res.status(500).json({ error: 'Failed to freeze cash ledger' });
  }
});

/**
 * PUT /api/ledgers/cash/update/:id
 * Update a cash ledger record (only if not frozen)
 */
router.put('/cash/update/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const hasRowAccess = await assertLedgerRecordAccess(req, res, 'cash_ledger', id);
    if (!hasRowAccess) return;
    const {
      date_of_deposit,
      reference_no,
      tax_period,
      description,
      transaction_type,
      igst_total_deposit,
      cgst_total_deposit,
      sgst_total_deposit,
      cess_total_deposit,
      igst_total_debit,
      cgst_total_debit,
      sgst_total_debit,
      cess_total_debit,
    } = req.body;

    // Check if record is frozen
    const checkResult = await pool.query(
      'SELECT is_frozen FROM cash_ledger WHERE id = $1',
      [id]
    );

    if (checkResult.rows.length === 0) {
      return res.status(404).json({ error: 'Record not found' });
    }

    if (checkResult.rows[0].is_frozen) {
      return res.status(400).json({ error: 'Cannot edit frozen records' });
    }

    const result = await pool.query(
      `UPDATE cash_ledger 
       SET date_of_deposit = $1, reference_no = $2, tax_period = $3, 
           description = $4, transaction_type = $5,
           igst_total_deposit = $6, cgst_total_deposit = $7, 
           sgst_total_deposit = $8, cess_total_deposit = $9,
           igst_total_debit = $10, cgst_total_debit = $11, 
           sgst_total_debit = $12, cess_total_debit = $13
       WHERE id = $14 AND is_frozen = FALSE
       RETURNING *`,
      [
        date_of_deposit, reference_no, tax_period, description, transaction_type,
        igst_total_deposit, cgst_total_deposit, sgst_total_deposit, cess_total_deposit,
        igst_total_debit, cgst_total_debit, sgst_total_debit, cess_total_debit,
        id
      ]
    );

    if (result.rows.length === 0) {
      return res.status(400).json({ error: 'Cannot update frozen record' });
    }

    res.json({ 
      success: true, 
      message: 'Cash ledger record updated successfully',
      data: result.rows[0]
    });
  } catch (error) {
    console.error('Error updating cash ledger:', error);
    res.status(500).json({ error: 'Failed to update cash ledger record' });
  }
});

// ============== LIABILITY LEDGER ==============

/**
 * GET /api/ledgers/liability/:clientId/:financialYearId
 */
router.get('/liability/:clientId/:financialYearId', async (req, res) => {
  try {
    const { clientId, financialYearId } = req.params;
    const allowedClientId = await assertClientAccess(req, res, clientId);
    if (!allowedClientId) return;
    const returnPeriod = String(req.query.returnPeriod || '').trim();
    const startDate = String(req.query.start_date || '').trim();
    const endDate = String(req.query.end_date || '').trim();
    if (!isIsoDate(startDate) || !isIsoDate(endDate)) {
      return res.status(400).json({ error: 'Invalid date format. Use YYYY-MM-DD.' });
    }

    const financialYearIdInt = toPositiveInt(financialYearId);
    if (!financialYearIdInt) {
      return res.status(400).json({ error: 'Valid financialYearId is required.' });
    }

    const params = [allowedClientId, financialYearIdInt];
    const filterSql = buildLedgerFilters(
      { returnPeriod, startDate, endDate },
      params,
      {
        periodColumnRef: 'tax_period',
        dateExpr: `TO_DATE(${toLedgerPeriodExpression('tax_period')}, 'MMYYYY')`,
      }
    );
    const selectColumns = isCompactResponse(req)
      ? `
          id, tax_period,
          gstr3b_igst, gstr3b_cgst, gstr3b_sgst, gstr3b_cess,
          gstr2b_igst, gstr2b_cgst, gstr2b_sgst, gstr2b_cess,
          diff_igst, diff_cgst, diff_sgst, diff_cess,
          cumulative_igst, cumulative_cgst, cumulative_sgst, cumulative_cess,
          percent_igst, percent_cgst, percent_sgst, percent_cess,
          is_frozen
        `
      : '*';

    const result = await pool.query(
      `SELECT ${selectColumns} FROM liability_ledger
       WHERE client_id = $1
          AND financial_year_id = $2${filterSql}
       ORDER BY TO_DATE(${toLedgerPeriodExpression('tax_period')}, 'MMYYYY') ASC NULLS LAST, id ASC`,
      params
    );

    // Calculate summary
    const summary = {
      totalRecords: result.rows.length,
      totalGstr3b: { igst: 0, cgst: 0, sgst: 0, cess: 0 },
      totalGstr2b: { igst: 0, cgst: 0, sgst: 0, cess: 0 },
      totalDiff: { igst: 0, cgst: 0, sgst: 0, cess: 0 },
    };

    result.rows.forEach(row => {
      summary.totalGstr3b.igst += parseFloat(row.gstr3b_igst || 0);
      summary.totalGstr3b.cgst += parseFloat(row.gstr3b_cgst || 0);
      summary.totalGstr3b.sgst += parseFloat(row.gstr3b_sgst || 0);
      summary.totalGstr3b.cess += parseFloat(row.gstr3b_cess || 0);
      
      summary.totalGstr2b.igst += parseFloat(row.gstr2b_igst || 0);
      summary.totalGstr2b.cgst += parseFloat(row.gstr2b_cgst || 0);
      summary.totalGstr2b.sgst += parseFloat(row.gstr2b_sgst || 0);
      summary.totalGstr2b.cess += parseFloat(row.gstr2b_cess || 0);
      
      summary.totalDiff.igst += parseFloat(row.diff_igst || 0);
      summary.totalDiff.cgst += parseFloat(row.diff_cgst || 0);
      summary.totalDiff.sgst += parseFloat(row.diff_sgst || 0);
      summary.totalDiff.cess += parseFloat(row.diff_cess || 0);
    });

    res.json({ data: result.rows, summary });
  } catch (error) {
    console.error('Error fetching liability ledger:', error);
    res.status(500).json({ error: 'Failed to fetch liability ledger' });
  }
});

/**
 * GET /api/ledgers/controls/:clientId/:financialYearId
 * Period-wise ledger reconciliation controls
 */
router.get('/controls/:clientId/:financialYearId', async (req, res) => {
  try {
    const { clientId, financialYearId } = req.params;
    const allowedClientId = await assertClientAccess(req, res, clientId);
    if (!allowedClientId) return;
    const financialYearIdInt = toPositiveInt(financialYearId);
    if (!financialYearIdInt) {
      return res.status(400).json({ error: 'Valid financialYearId is required.' });
    }

    const returnPeriod = String(req.query.returnPeriod || '').trim();
    const startDate = String(req.query.start_date || '').trim();
    const endDate = String(req.query.end_date || '').trim();
    if (!isIsoDate(startDate) || !isIsoDate(endDate)) {
      return res.status(400).json({ error: 'Invalid date format. Use YYYY-MM-DD.' });
    }

    const params = [allowedClientId, financialYearIdInt];
    const filterSql = buildLedgerFilters(
      { returnPeriod, startDate, endDate },
      params,
      {
        periodColumnRef: 'tax_period',
        dateExpr: `TO_DATE(${toLedgerPeriodExpression('tax_period')}, 'MMYYYY')`,
      }
    );

    const liabilityRows = await pool.query(
      `SELECT * FROM liability_ledger
       WHERE client_id = $1
         AND financial_year_id = $2${filterSql}
       ORDER BY TO_DATE(${toLedgerPeriodExpression('tax_period')}, 'MMYYYY') ASC NULLS LAST, id ASC`,
      params
    );

    const rows = liabilityRows.rows.map((row) => {
      const gstr3bTotal =
        Number(row.gstr3b_igst || 0) +
        Number(row.gstr3b_cgst || 0) +
        Number(row.gstr3b_sgst || 0) +
        Number(row.gstr3b_cess || 0);
      const gstr2bTotal =
        Number(row.gstr2b_igst || 0) +
        Number(row.gstr2b_cgst || 0) +
        Number(row.gstr2b_sgst || 0) +
        Number(row.gstr2b_cess || 0);
      const diffTotal =
        Number(row.diff_igst || 0) +
        Number(row.diff_cgst || 0) +
        Number(row.diff_sgst || 0) +
        Number(row.diff_cess || 0);
      const cumulativeTotal =
        Number(row.cumulative_igst || 0) +
        Number(row.cumulative_cgst || 0) +
        Number(row.cumulative_sgst || 0) +
        Number(row.cumulative_cess || 0);
      const absoluteDiff = Math.abs(diffTotal);
      const controlStatus = absoluteDiff <= 1 ? 'Balanced' : absoluteDiff <= 100 ? 'Review' : 'Critical';

      return {
        id: row.id,
        tax_period: row.tax_period,
        return_period_code: normalizeReturnPeriod(row.tax_period),
        gstr3b_total: gstr3bTotal,
        gstr2b_total: gstr2bTotal,
        diff_total: diffTotal,
        cumulative_diff_total: cumulativeTotal,
        is_frozen: row.is_frozen,
        control_status: controlStatus,
      };
    });

    const summary = rows.reduce(
      (acc, row) => {
        acc.totalPeriods += 1;
        acc.totalGstr3b += Number(row.gstr3b_total || 0);
        acc.totalGstr2b += Number(row.gstr2b_total || 0);
        acc.totalDiff += Number(row.diff_total || 0);
        if (row.control_status === 'Balanced') acc.balancedPeriods += 1;
        if (row.control_status === 'Review') acc.reviewPeriods += 1;
        if (row.control_status === 'Critical') acc.criticalPeriods += 1;
        return acc;
      },
      {
        totalPeriods: 0,
        balancedPeriods: 0,
        reviewPeriods: 0,
        criticalPeriods: 0,
        totalGstr3b: 0,
        totalGstr2b: 0,
        totalDiff: 0,
      }
    );

    return res.json({ data: rows, summary });
  } catch (error) {
    console.error('Error fetching ledger controls:', error);
    return res.status(500).json({ error: 'Failed to fetch ledger controls' });
  }
});

/**
 * POST /api/ledgers/liability/import
 * Import liability ledger from Excel
 */
router.post('/liability/import', upload.single('file'), async (req, res) => {
  const client = await pool.connect();
  try {
    const { clientId, financialYearId, gstin } = req.body;
    const allowedClientId = await assertClientAccess(req, res, clientId);
    if (!allowedClientId) return;
    
    if (!req.file) {
      return res.status(400).json({ error: 'No file uploaded' });
    }

    // Create upload record
    const uploadResult = await client.query(
      `INSERT INTO uploads (client_id, financial_year_id, file_type, file_name, upload_type, status)
       VALUES ($1, $2, 'LIABILITY_LEDGER', $3, 'LIABILITY_LEDGER', 'processing')
       RETURNING id`,
      [allowedClientId, financialYearId, req.file.originalname]
    );
    const uploadId = uploadResult.rows[0].id;

    // Read Excel file
    const workbook = XLSX.readFile(req.file.path);
    const sheetName = workbook.SheetNames[0];
    const sheet = workbook.Sheets[sheetName];
    const data = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });

    // Find data start row (first row with tax period)
    let dataStartRow = -1;
    for (let i = 0; i < data.length; i++) {
      if (data[i][0] && String(data[i][0]).match(/[A-Za-z]{3}-\d{2}/)) {
        dataStartRow = i;
        break;
      }
    }

    if (dataStartRow === -1) {
      await client.query(
        `UPDATE uploads SET status = 'error', error_message = $1 WHERE id = $2`,
        ['Data rows not found in Excel', uploadId]
      );
      await fs.unlink(req.file.path);
      return res.status(400).json({ error: 'Invalid Excel format: Data rows not found' });
    }

    const records = [];
    let cumulativeIgst = 0, cumulativeCgst = 0, cumulativeSgst = 0, cumulativeCess = 0;
    
    for (let i = dataStartRow; i < data.length; i++) {
      const row = data[i];
      if (!row[0] || !String(row[0]).match(/[A-Za-z]{3}-\d{2}/)) continue;
      
      const taxPeriod = String(row[0]);
      const gstr3bIgst = parseFloat(row[1]) || 0;
      const gstr3bCgst = parseFloat(row[2]) || 0;
      const gstr3bSgst = parseFloat(row[3]) || 0;
      const gstr3bCess = parseFloat(row[4]) || 0;
      
      const gstr2bIgst = parseFloat(row[5]) || 0;
      const gstr2bCgst = parseFloat(row[6]) || 0;
      const gstr2bSgst = parseFloat(row[7]) || 0;
      const gstr2bCess = parseFloat(row[8]) || 0;
      
      const diffIgst = gstr3bIgst - gstr2bIgst;
      const diffCgst = gstr3bCgst - gstr2bCgst;
      const diffSgst = gstr3bSgst - gstr2bSgst;
      const diffCess = gstr3bCess - gstr2bCess;
      
      cumulativeIgst += diffIgst;
      cumulativeCgst += diffCgst;
      cumulativeSgst += diffSgst;
      cumulativeCess += diffCess;
      
      const percentIgst = gstr2bIgst !== 0 ? (cumulativeIgst / gstr2bIgst) * 100 : 0;
      const percentCgst = gstr2bCgst !== 0 ? (cumulativeCgst / gstr2bCgst) * 100 : 0;
      const percentSgst = gstr2bSgst !== 0 ? (cumulativeSgst / gstr2bSgst) * 100 : 0;
      const percentCess = gstr2bCess !== 0 ? (cumulativeCess / gstr2bCess) * 100 : 0;
      
      records.push({
        tax_period: taxPeriod,
        gstr3b_igst: gstr3bIgst,
        gstr3b_cgst: gstr3bCgst,
        gstr3b_sgst: gstr3bSgst,
        gstr3b_cess: gstr3bCess,
        gstr2b_igst: gstr2bIgst,
        gstr2b_cgst: gstr2bCgst,
        gstr2b_sgst: gstr2bSgst,
        gstr2b_cess: gstr2bCess,
        diff_igst: diffIgst,
        diff_cgst: diffCgst,
        diff_sgst: diffSgst,
        diff_cess: diffCess,
        cumulative_igst: cumulativeIgst,
        cumulative_cgst: cumulativeCgst,
        cumulative_sgst: cumulativeSgst,
        cumulative_cess: cumulativeCess,
        percent_igst: percentIgst,
        percent_cgst: percentCgst,
        percent_sgst: percentSgst,
        percent_cess: percentCess,
      });
    }

    await client.query('BEGIN');

    // Insert or update records
    for (const record of records) {
      await client.query(
        `INSERT INTO liability_ledger (
          client_id, financial_year_id, upload_id, gstin, tax_period,
          gstr3b_igst, gstr3b_cgst, gstr3b_sgst, gstr3b_cess,
          gstr2b_igst, gstr2b_cgst, gstr2b_sgst, gstr2b_cess,
          diff_igst, diff_cgst, diff_sgst, diff_cess,
          cumulative_igst, cumulative_cgst, cumulative_sgst, cumulative_cess,
          percent_igst, percent_cgst, percent_sgst, percent_cess
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25)
        ON CONFLICT (client_id, financial_year_id, tax_period)
        DO UPDATE SET
          gstr3b_igst = EXCLUDED.gstr3b_igst,
          gstr3b_cgst = EXCLUDED.gstr3b_cgst,
          gstr3b_sgst = EXCLUDED.gstr3b_sgst,
          gstr3b_cess = EXCLUDED.gstr3b_cess,
          gstr2b_igst = EXCLUDED.gstr2b_igst,
          gstr2b_cgst = EXCLUDED.gstr2b_cgst,
          gstr2b_sgst = EXCLUDED.gstr2b_sgst,
          gstr2b_cess = EXCLUDED.gstr2b_cess,
          diff_igst = EXCLUDED.diff_igst,
          diff_cgst = EXCLUDED.diff_cgst,
          diff_sgst = EXCLUDED.diff_sgst,
          diff_cess = EXCLUDED.diff_cess,
          cumulative_igst = EXCLUDED.cumulative_igst,
          cumulative_cgst = EXCLUDED.cumulative_cgst,
          cumulative_sgst = EXCLUDED.cumulative_sgst,
          cumulative_cess = EXCLUDED.cumulative_cess,
          percent_igst = EXCLUDED.percent_igst,
          percent_cgst = EXCLUDED.percent_cgst,
          percent_sgst = EXCLUDED.percent_sgst,
          percent_cess = EXCLUDED.percent_cess,
          upload_id = EXCLUDED.upload_id,
          updated_at = CURRENT_TIMESTAMP`,
        [
          allowedClientId, financialYearId, uploadId, gstin, record.tax_period,
          record.gstr3b_igst, record.gstr3b_cgst, record.gstr3b_sgst, record.gstr3b_cess,
          record.gstr2b_igst, record.gstr2b_cgst, record.gstr2b_sgst, record.gstr2b_cess,
          record.diff_igst, record.diff_cgst, record.diff_sgst, record.diff_cess,
          record.cumulative_igst, record.cumulative_cgst, record.cumulative_sgst, record.cumulative_cess,
          record.percent_igst, record.percent_cgst, record.percent_sgst, record.percent_cess
        ]
      );
    }

    await client.query(
      `UPDATE uploads SET status = 'completed', records_processed = $1 WHERE id = $2`,
      [records.length, uploadId]
    );

    await client.query('COMMIT');
    await fs.unlink(req.file.path);

    res.json({ 
      success: true, 
      message: `Successfully imported ${records.length} liability ledger records`,
      recordCount: records.length,
      uploadId
    });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Error importing liability ledger:', error);
    if (req.file) await fs.unlink(req.file.path).catch(() => {});
    res.status(500).json({ error: 'Failed to import liability ledger', details: error.message });
  } finally {
    client.release();
  }
});

/**
 * DELETE /api/ledgers/liability/:clientId/:financialYearId
 */
router.delete('/liability/:clientId/:financialYearId', async (req, res) => {
  try {
    const { clientId, financialYearId } = req.params;
    const allowedClientId = await assertClientAccess(req, res, clientId);
    if (!allowedClientId) return;
    
    const result = await pool.query(
      `DELETE FROM liability_ledger 
       WHERE client_id = $1 AND financial_year_id = $2 AND is_frozen = FALSE
       RETURNING id`,
      [allowedClientId, financialYearId]
    );

    res.json({ 
      success: true, 
      message: `Deleted ${result.rowCount} liability ledger records`,
      deletedCount: result.rowCount
    });
  } catch (error) {
    console.error('Error deleting liability ledger:', error);
    res.status(500).json({ error: 'Failed to delete liability ledger' });
  }
});

/**
 * PUT /api/ledgers/liability/freeze/:clientId/:financialYearId
 */
router.put('/liability/freeze/:clientId/:financialYearId', async (req, res) => {
  try {
    const { clientId, financialYearId } = req.params;
    const allowedClientId = await assertClientAccess(req, res, clientId);
    if (!allowedClientId) return;
    
    const result = await pool.query(
      `UPDATE liability_ledger 
       SET is_frozen = TRUE 
       WHERE client_id = $1 AND financial_year_id = $2`,
      [allowedClientId, financialYearId]
    );

    res.json({ 
      success: true, 
      message: `Froze ${result.rowCount} liability ledger records`,
      frozenCount: result.rowCount
    });
  } catch (error) {
    console.error('Error freezing liability ledger:', error);
    res.status(500).json({ error: 'Failed to freeze liability ledger' });
  }
});

/**
 * PUT /api/ledgers/liability/update/:id
 * Update a liability ledger record (only if not frozen)
 */
router.put('/liability/update/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const hasRowAccess = await assertLedgerRecordAccess(req, res, 'liability_ledger', id);
    if (!hasRowAccess) return;
    const {
      tax_period,
      gstr3b_igst,
      gstr3b_cgst,
      gstr3b_sgst,
      gstr2b_igst,
      gstr2b_cgst,
      gstr2b_sgst,
    } = req.body;

    // Check if record is frozen
    const checkResult = await pool.query(
      'SELECT is_frozen FROM liability_ledger WHERE id = $1',
      [id]
    );

    if (checkResult.rows.length === 0) {
      return res.status(404).json({ error: 'Record not found' });
    }

    if (checkResult.rows[0].is_frozen) {
      return res.status(400).json({ error: 'Cannot edit frozen records' });
    }

    // Calculate differences
    const diff_igst = parseFloat(gstr3b_igst || 0) - parseFloat(gstr2b_igst || 0);
    const diff_cgst = parseFloat(gstr3b_cgst || 0) - parseFloat(gstr2b_cgst || 0);
    const diff_sgst = parseFloat(gstr3b_sgst || 0) - parseFloat(gstr2b_sgst || 0);

    const result = await pool.query(
      `UPDATE liability_ledger 
       SET tax_period = $1, gstr3b_igst = $2, gstr3b_cgst = $3, gstr3b_sgst = $4,
           gstr2b_igst = $5, gstr2b_cgst = $6, gstr2b_sgst = $7,
           diff_igst = $8, diff_cgst = $9, diff_sgst = $10
       WHERE id = $11 AND is_frozen = FALSE
       RETURNING *`,
      [
        tax_period, gstr3b_igst, gstr3b_cgst, gstr3b_sgst,
        gstr2b_igst, gstr2b_cgst, gstr2b_sgst,
        diff_igst, diff_cgst, diff_sgst,
        id
      ]
    );

    if (result.rows.length === 0) {
      return res.status(400).json({ error: 'Cannot update frozen record' });
    }

    res.json({ 
      success: true, 
      message: 'Liability ledger record updated successfully',
      data: result.rows[0]
    });
  } catch (error) {
    console.error('Error updating liability ledger:', error);
    res.status(500).json({ error: 'Failed to update liability ledger record' });
  }
});

// ============== UTILITY FUNCTIONS ==============

function parseCSVLine(line) {
  const values = [];
  let current = '';
  let inQuotes = false;
  
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    
    if (char === '"') {
      inQuotes = !inQuotes;
    } else if (char === ',' && !inQuotes) {
      values.push(current.trim());
      current = '';
    } else {
      current += char;
    }
  }
  
  values.push(current.trim());
  return values;
}

function cleanValue(value) {
  if (!value) return '';
  return String(value).replace(/^["']|["']$/g, '').trim();
}

function parseFloatValue(value) {
  if (!value || value === '-' || value === '') return 0;
  const cleaned = String(value).replace(/[,"]/g, '');
  const parsed = parseFloat(cleaned);
  return isNaN(parsed) ? 0 : parsed;
}

function parseIntValue(value) {
  if (!value || value === '-' || value === '') return null;
  const cleaned = String(value).replace(/[,"]/g, '');
  const parsed = parseInt(cleaned);
  return isNaN(parsed) ? null : parsed;
}

module.exports = router;

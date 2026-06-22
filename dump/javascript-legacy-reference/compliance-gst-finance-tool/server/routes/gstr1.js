const express = require('express');
const multer = require('multer');
const xlsx = require('xlsx');
const path = require('path');
const fs = require('fs');
const pool = require('../config/database');
const authMiddleware = require('../middleware/auth');
const { enforceClientAccess } = require('../middleware/clientAccess');
const { createFingerprint, safeUnlink, withDbTransaction } = require('../utils/importUtils');
const { createUploadRecord, finalizeUpload, recordValidationErrors } = require('../utils/uploadTracking');
const { loadFinancialYearById, isReturnPeriodInFinancialYear } = require('../utils/financialYearPeriod');
const {
  buildEffectiveGstr1Rows,
  filterEffectiveGstr1Rows,
  summarizeGstr1Rows,
} = require('../utils/gstr1Amendments');

const router = express.Router();
router.use(authMiddleware);
router.use(enforceClientAccess());

// Column guarantees are now handled by centralized schema migrations during server startup.

const GSTIN_REGEX = /^[0-9A-Z]{15}$/;

const toPositiveInt = (value) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
};

const normalizeGstin = (value) => {
  const normalized = String(value || '').trim().toUpperCase();
  return GSTIN_REGEX.test(normalized) ? normalized : '';
};

const selectedGstinFromRequest = (req) => normalizeGstin(
  req?.body?.selectedGstin ||
  req?.body?.selected_gstin ||
  req?.query?.gstin ||
  req?.query?.selectedGstin ||
  req?.query?.selected_gstin ||
  req?.platformContext?.selectedGstin ||
  req?.headers?.['x-selected-gstin'] ||
  req?.headers?.['x-company-gstin']
);

const hasRequestedGstinScope = (req, requestedGstinId) =>
  Boolean(toPositiveInt(requestedGstinId) || selectedGstinFromRequest(req));

const resolveGstinId = async (clientId, gstin, requestedGstinId, req = null, options = {}) => {
  const fallbackToPrimary = options.fallbackToPrimary !== false;
  const selectedGstin = normalizeGstin(gstin) || selectedGstinFromRequest(req);
  if (selectedGstin) {
    const lookup = await pool.query(
      `SELECT id FROM client_gstins WHERE client_id = $1 AND gstin = $2`,
      [clientId, selectedGstin]
    );
    if (lookup.rows.length > 0) return lookup.rows[0].id;
  }
  const direct = toPositiveInt(requestedGstinId);
  if (direct) {
    const lookup = await pool.query(
      `SELECT id FROM client_gstins WHERE client_id = $1 AND id = $2`,
      [clientId, direct]
    );
    if (lookup.rows.length > 0) return lookup.rows[0].id;
  }
  if (!fallbackToPrimary) return null;
  const primary = await pool.query(
    `SELECT id FROM client_gstins WHERE client_id = $1 ORDER BY is_primary DESC, created_at LIMIT 1`,
    [clientId]
  );
  return primary.rows[0]?.id || null;
};

const buildGstr1Fingerprint = (record) =>
  createFingerprint([
    record.invoice_type,
    record.receiver_gstin || record.party_gstin || '',
    record.invoice_number,
    record.invoice_date || '',
    record.taxable_value || 0,
    record.igst || 0,
    record.cgst || 0,
    record.sgst || 0,
    record.cess || 0,
    record.invoice_value || 0,
    record.place_of_supply || '',
    record.note_type || '',
    record.hsn_code || '',
    record.description || '',
    record.uqc || '',
    record.quantity || 0,
    record.nil_rated || 0,
    record.exempted || 0,
    record.non_gst || 0,
  ]);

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
    const allowedTypes = ['.xlsx', '.xls', '.csv', '.json'];
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowedTypes.includes(ext)) {
      cb(null, true);
    } else {
      cb(new Error('Only Excel, CSV and JSON files are allowed'));
    }
  },
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB limit
});

// Helper function to parse Excel/CSV
// Do NOT use cellDates: true - it creates incorrect Date objects
const parseExcelFile = (filePath) => {
  const workbook = xlsx.readFile(filePath);
  const sheets = {};
  
  workbook.SheetNames.forEach((sheetName) => {
    sheets[sheetName] = xlsx.utils.sheet_to_json(workbook.Sheets[sheetName], { raw: true, defval: '' });
  });
  
  return sheets;
};

// Helper to parse GST portal JSON format date (DD-MM-YYYY) to ISO date
// Also handles JS Date objects from Excel imports
const parseGSTDate = (dateStr) => {
  if (!dateStr) return null;
  
  // Handle JS Date objects from xlsx with cellDates: true
  if (dateStr instanceof Date && !Number.isNaN(dateStr.getTime())) {
    const y = dateStr.getFullYear();
    const m = String(dateStr.getMonth() + 1).padStart(2, '0');
    const d = String(dateStr.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  
  // Handle Excel serial numbers - use xlsx library's correct conversion
  if (typeof dateStr === 'number' && Number.isFinite(dateStr)) {
    const parsed = xlsx.SSF.parse_date_code(dateStr);
    if (parsed && parsed.y && parsed.m && parsed.d) {
      return `${parsed.y}-${String(parsed.m).padStart(2, '0')}-${String(parsed.d).padStart(2, '0')}`;
    }
    return null;
  }
  
  // String format: DD-MM-YYYY
  const parts = String(dateStr).split('-');
  if (parts.length === 3) {
    // Check if it's DD-MM-YYYY or YYYY-MM-DD
    if (parts[0].length === 4) {
      return dateStr; // Already YYYY-MM-DD
    }
    return `${parts[2]}-${parts[1]}-${parts[0]}`; // Convert DD-MM-YYYY to YYYY-MM-DD
  }
  return dateStr;
};

// Helper to get state name from state code
const stateCodeToName = {
  '01': 'Jammu and Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh',
  '05': 'Uttarakhand', '06': 'Haryana', '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh',
  '10': 'Bihar', '11': 'Sikkim', '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur',
  '15': 'Mizoram', '16': 'Tripura', '17': 'Meghalaya', '18': 'Assam', '19': 'West Bengal',
  '20': 'Jharkhand', '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh',
  '24': 'Gujarat', '26': 'Dadra and Nagar Haveli and Daman and Diu', '27': 'Maharashtra',
  '28': 'Andhra Pradesh (Old)', '29': 'Karnataka', '30': 'Goa', '31': 'Lakshadweep',
  '32': 'Kerala', '33': 'Tamil Nadu', '34': 'Puducherry', '35': 'Andaman and Nicobar Islands',
  '36': 'Telangana', '37': 'Andhra Pradesh', '38': 'Ladakh', '97': 'Other Territory',
};

const toAmount = (value) => {
  const parsed = parseFloat(value || 0);
  return Number.isFinite(parsed) ? parsed : 0;
};

const stateValueToName = (value) => stateCodeToName[value] || value || '';

const totalItemAmounts = (items = []) => {
  const totals = { taxable: 0, igst: 0, cgst: 0, sgst: 0, cess: 0, rate: 0 };
  if (!Array.isArray(items)) return totals;

  items.forEach((item) => {
    const det = item?.itm_det || item || {};
    totals.taxable += toAmount(det.txval || det.ad_amt);
    totals.igst += toAmount(det.iamt);
    totals.cgst += toAmount(det.camt);
    totals.sgst += toAmount(det.samt);
    totals.cess += toAmount(det.csamt);
    if (det.rt !== undefined && det.rt !== null && det.rt !== '') totals.rate = toAmount(det.rt);
  });
  return totals;
};

const pushInvoiceRecord = (records, {
  invoiceType,
  filerGstin,
  receiverGstin = '',
  receiverName = '',
  invoice = {},
  placeOfSupply = '',
  reverseCharge = 'N',
  rawData = null,
  noteType = null,
}) => {
  const totals = totalItemAmounts(invoice.itms || []);
  records.push({
    invoice_type: invoiceType,
    supplier_gstin: filerGstin,
    receiver_gstin: receiverGstin,
    receiver_name: receiverName || receiverGstin || '',
    invoice_number: invoice.inum || invoice.nt_num || invoice.doc_num || '',
    invoice_date: parseGSTDate(invoice.idt || invoice.nt_dt || invoice.doc_dt),
    invoice_value: toAmount(invoice.val),
    place_of_supply: stateValueToName(placeOfSupply || invoice.pos),
    reverse_charge: reverseCharge || invoice.rchrg || 'N',
    taxable_value: totals.taxable,
    igst: totals.igst,
    cgst: totals.cgst,
    sgst: totals.sgst,
    cess: totals.cess,
    rate: totals.rate,
    note_type: noteType,
    raw_data: rawData || invoice,
  });
};

// Parse GSTR-1 JSON from GST Portal
const parseGSTR1Json = (jsonData) => {
  const records = [];
  
  // Extract return period from fp (MMYYYY format)
  const fp = jsonData.fp || '';
  const returnPeriod = fp; // Keep as MMYYYY format
  const filerGstin = jsonData.gstin || '';
  const filingDate = parseGSTDate(jsonData.fil_dt);
  
  // Process B2B transactions
  if (jsonData.b2b && Array.isArray(jsonData.b2b)) {
    jsonData.b2b.forEach((party) => {
      const receiverGstin = party.ctin || '';
      
      if (party.inv && Array.isArray(party.inv)) {
        party.inv.forEach((inv) => {
          // Calculate totals from items
          let totalTaxable = 0, totalIgst = 0, totalCgst = 0, totalSgst = 0, totalCess = 0, rate = 0;
          
          if (inv.itms && Array.isArray(inv.itms)) {
            inv.itms.forEach((item) => {
              const det = item.itm_det || {};
              totalTaxable += parseFloat(det.txval || 0);
              totalIgst += parseFloat(det.iamt || 0);
              totalCgst += parseFloat(det.camt || 0);
              totalSgst += parseFloat(det.samt || 0);
              totalCess += parseFloat(det.csamt || 0);
              rate = parseFloat(det.rt || 0); // Take last rate
            });
          }
          
          records.push({
            invoice_type: 'B2B',
            supplier_gstin: filerGstin,
            receiver_gstin: receiverGstin,
            receiver_name: receiverGstin || '',
            invoice_number: inv.inum || '',
            invoice_date: parseGSTDate(inv.idt),
            invoice_value: parseFloat(inv.val || 0),
            place_of_supply: stateCodeToName[inv.pos] || inv.pos || '',
            reverse_charge: inv.rchrg || 'N',
            taxable_value: totalTaxable,
            igst: totalIgst,
            cgst: totalCgst,
            sgst: totalSgst,
            cess: totalCess,
            rate: rate,
            raw_data: inv,
          });
        });
      }
    });
  }
  
  // Process B2CS (B2C Small) transactions
  if (jsonData.b2cs && Array.isArray(jsonData.b2cs)) {
    jsonData.b2cs.forEach((item) => {
      records.push({
        invoice_type: 'B2CS',
        supplier_gstin: filerGstin,
        receiver_gstin: '',
        receiver_name: 'B2C Consumers',
        invoice_number: '',
        invoice_date: null,
        invoice_value: 0,
        place_of_supply: stateCodeToName[item.pos] || item.pos || '',
        reverse_charge: 'N',
        taxable_value: parseFloat(item.txval || 0),
        igst: parseFloat(item.iamt || 0),
        cgst: parseFloat(item.camt || 0),
        sgst: parseFloat(item.samt || 0),
        cess: parseFloat(item.csamt || 0),
        rate: parseFloat(item.rt || 0),
        raw_data: item,
      });
    });
  }
  
  // Process B2CL (B2C Large) transactions
  if (jsonData.b2cl && Array.isArray(jsonData.b2cl)) {
    jsonData.b2cl.forEach((state) => {
      if (state.inv && Array.isArray(state.inv)) {
        state.inv.forEach((inv) => {
          let totalTaxable = 0, totalIgst = 0, totalCess = 0, rate = 0;
          
          if (inv.itms && Array.isArray(inv.itms)) {
            inv.itms.forEach((item) => {
              const det = item.itm_det || {};
              totalTaxable += parseFloat(det.txval || 0);
              totalIgst += parseFloat(det.iamt || 0);
              totalCess += parseFloat(det.csamt || 0);
              rate = parseFloat(det.rt || 0);
            });
          }
          
          records.push({
            invoice_type: 'B2CL',
            supplier_gstin: filerGstin,
            receiver_gstin: '',
            receiver_name: 'B2C Large Consumer',
            invoice_number: inv.inum || '',
            invoice_date: parseGSTDate(inv.idt),
            invoice_value: parseFloat(inv.val || 0),
            place_of_supply: stateCodeToName[state.pos] || state.pos || '',
            reverse_charge: 'N',
            taxable_value: totalTaxable,
            igst: totalIgst,
            cgst: 0,
            sgst: 0,
            cess: totalCess,
            rate: rate,
            raw_data: inv,
          });
        });
      }
    });
  }
  
  // Process CDNR (Credit/Debit Notes - Registered)
  if (jsonData.cdnr && Array.isArray(jsonData.cdnr)) {
    jsonData.cdnr.forEach((party) => {
      const receiverGstin = party.ctin || '';
      
      if (party.nt && Array.isArray(party.nt)) {
        party.nt.forEach((note) => {
          let totalTaxable = 0, totalIgst = 0, totalCgst = 0, totalSgst = 0, totalCess = 0, rate = 0;
          
          if (note.itms && Array.isArray(note.itms)) {
            note.itms.forEach((item) => {
              const det = item.itm_det || {};
              totalTaxable += parseFloat(det.txval || 0);
              totalIgst += parseFloat(det.iamt || 0);
              totalCgst += parseFloat(det.camt || 0);
              totalSgst += parseFloat(det.samt || 0);
              totalCess += parseFloat(det.csamt || 0);
              rate = parseFloat(det.rt || 0);
            });
          }
          
          records.push({
            invoice_type: note.ntty === 'C' ? 'CDNR-C' : 'CDNR-D',
            supplier_gstin: filerGstin,
            receiver_gstin: receiverGstin,
            receiver_name: receiverGstin || '',
            invoice_number: note.nt_num || '',
            invoice_date: parseGSTDate(note.nt_dt),
            invoice_value: parseFloat(note.val || 0),
            place_of_supply: stateCodeToName[note.pos] || note.pos || '',
            reverse_charge: note.rchrg || 'N',
            taxable_value: totalTaxable,
            igst: totalIgst,
            cgst: totalCgst,
            sgst: totalSgst,
            cess: totalCess,
            rate: rate,
            raw_data: note,
          });
        });
      }
    });
  }
  
  // Process CDNUR (Credit/Debit Notes - Unregistered)
  if (jsonData.cdnur && Array.isArray(jsonData.cdnur)) {
    jsonData.cdnur.forEach((note) => {
      let totalTaxable = 0, totalIgst = 0, totalCess = 0, rate = 0;
      
      if (note.itms && Array.isArray(note.itms)) {
        note.itms.forEach((item) => {
          const det = item.itm_det || {};
          totalTaxable += parseFloat(det.txval || 0);
          totalIgst += parseFloat(det.iamt || 0);
          totalCess += parseFloat(det.csamt || 0);
          rate = parseFloat(det.rt || 0);
        });
      }
      
      records.push({
        invoice_type: note.ntty === 'C' ? 'CDNUR-C' : 'CDNUR-D',
        supplier_gstin: filerGstin,
        receiver_gstin: '',
        receiver_name: 'Unregistered',
        invoice_number: note.nt_num || '',
        invoice_date: parseGSTDate(note.nt_dt),
        invoice_value: parseFloat(note.val || 0),
        place_of_supply: stateCodeToName[note.pos] || note.pos || '',
        reverse_charge: 'N',
        taxable_value: totalTaxable,
        igst: totalIgst,
        cgst: 0,
        sgst: 0,
        cess: totalCess,
        rate: rate,
        raw_data: note,
      });
    });
  }
  
  // Process EXP (Exports)
  if (jsonData.exp && Array.isArray(jsonData.exp)) {
    jsonData.exp.forEach((expType) => {
      if (expType.inv && Array.isArray(expType.inv)) {
        expType.inv.forEach((inv) => {
          let totalTaxable = 0, totalIgst = 0, totalCess = 0, rate = 0;
          
          if (inv.itms && Array.isArray(inv.itms)) {
            inv.itms.forEach((item) => {
              totalTaxable += parseFloat(item.txval || 0);
              totalIgst += parseFloat(item.iamt || 0);
              totalCess += parseFloat(item.csamt || 0);
              rate = parseFloat(item.rt || 0);
            });
          }
          
          records.push({
            invoice_type: 'EXP',
            supplier_gstin: filerGstin,
            receiver_gstin: '',
            receiver_name: 'Export',
            invoice_number: inv.inum || '',
            invoice_date: parseGSTDate(inv.idt),
            invoice_value: parseFloat(inv.val || 0),
            place_of_supply: '96-Foreign Country',
            reverse_charge: 'N',
            taxable_value: totalTaxable,
            igst: totalIgst,
            cgst: 0,
            sgst: 0,
            cess: totalCess,
            rate: rate,
            raw_data: inv,
          });
        });
      }
    });
  }

  // Process amended invoice/note/export sections commonly present in GST portal JSON.
  if (Array.isArray(jsonData.b2ba)) {
    jsonData.b2ba.forEach((party) => {
      const receiverGstin = party.ctin || '';
      (party.inv || []).forEach((inv) => pushInvoiceRecord(records, {
        invoiceType: 'B2BA',
        filerGstin,
        receiverGstin,
        receiverName: receiverGstin,
        invoice: inv,
        placeOfSupply: inv.pos,
        reverseCharge: inv.rchrg,
      }));
    });
  }

  if (Array.isArray(jsonData.b2cla)) {
    jsonData.b2cla.forEach((state) => {
      (state.inv || []).forEach((inv) => pushInvoiceRecord(records, {
        invoiceType: 'B2CLA',
        filerGstin,
        receiverName: 'B2C Large Consumer',
        invoice: inv,
        placeOfSupply: state.pos || inv.pos,
      }));
    });
  }

  if (Array.isArray(jsonData.b2csa)) {
    jsonData.b2csa.forEach((item) => {
      records.push({
        invoice_type: 'B2CSA',
        supplier_gstin: filerGstin,
        receiver_gstin: '',
        receiver_name: 'B2C Consumers',
        invoice_number: '',
        invoice_date: null,
        invoice_value: toAmount(item.val),
        place_of_supply: stateValueToName(item.pos),
        reverse_charge: 'N',
        taxable_value: toAmount(item.txval),
        igst: toAmount(item.iamt),
        cgst: toAmount(item.camt),
        sgst: toAmount(item.samt),
        cess: toAmount(item.csamt),
        rate: toAmount(item.rt),
        raw_data: item,
      });
    });
  }

  if (Array.isArray(jsonData.cdnra)) {
    jsonData.cdnra.forEach((party) => {
      const receiverGstin = party.ctin || '';
      (party.nt || []).forEach((note) => pushInvoiceRecord(records, {
        invoiceType: note.ntty === 'C' ? 'CDNRA-C' : 'CDNRA-D',
        filerGstin,
        receiverGstin,
        receiverName: receiverGstin,
        invoice: note,
        placeOfSupply: note.pos,
        reverseCharge: note.rchrg,
        noteType: note.ntty === 'C' ? 'Credit Note' : 'Debit Note',
      }));
    });
  }

  if (Array.isArray(jsonData.cdnura)) {
    jsonData.cdnura.forEach((note) => pushInvoiceRecord(records, {
      invoiceType: note.ntty === 'C' ? 'CDNURA-C' : 'CDNURA-D',
      filerGstin,
      receiverName: 'Unregistered',
      invoice: note,
      placeOfSupply: note.pos,
      noteType: note.ntty === 'C' ? 'Credit Note' : 'Debit Note',
    }));
  }

  if (Array.isArray(jsonData.expa)) {
    jsonData.expa.forEach((expType) => {
      (expType.inv || []).forEach((inv) => pushInvoiceRecord(records, {
        invoiceType: 'EXP-A',
        filerGstin,
        receiverName: 'Export',
        invoice: inv,
        placeOfSupply: '96-Foreign Country',
      }));
    });
  }

  // Advances and advance adjustments.
  [
    ['at', 'AT'],
    ['ata', 'AT'],
    ['txpd', 'ATADJ'],
    ['txpda', 'ATADJ'],
    ['atadj', 'ATADJ'],
  ].forEach(([key, invoiceType]) => {
    if (!Array.isArray(jsonData[key])) return;
    jsonData[key].forEach((item, index) => {
      const itemTotals = item.itms ? totalItemAmounts(item.itms) : {
        taxable: toAmount(item.ad_amt || item.txval),
        igst: toAmount(item.iamt),
        cgst: toAmount(item.camt),
        sgst: toAmount(item.samt),
        cess: toAmount(item.csamt),
        rate: toAmount(item.rt),
      };
      records.push({
        invoice_type: invoiceType,
        supplier_gstin: filerGstin,
        receiver_gstin: '',
        receiver_name: invoiceType === 'AT' ? 'Advance Tax' : 'Advance Adjustment',
        invoice_number: `${invoiceType}-${key.toUpperCase()}-${index + 1}`,
        invoice_date: null,
        invoice_value: itemTotals.taxable + itemTotals.igst + itemTotals.cgst + itemTotals.sgst + itemTotals.cess,
        place_of_supply: stateValueToName(item.pos),
        reverse_charge: 'N',
        taxable_value: itemTotals.taxable,
        igst: itemTotals.igst,
        cgst: itemTotals.cgst,
        sgst: itemTotals.sgst,
        cess: itemTotals.cess,
        rate: itemTotals.rate,
        raw_data: item,
      });
    });
  });

  const nilRows = Array.isArray(jsonData.nil?.inv)
    ? jsonData.nil.inv
    : (Array.isArray(jsonData.nil) ? jsonData.nil : []);
  nilRows.forEach((item, index) => {
    const nilRated = toAmount(item.nil_amt || item.nil_rated);
    const exempted = toAmount(item.expt_amt || item.exempted);
    const nonGst = toAmount(item.ngsup_amt || item.non_gst);
    records.push({
      invoice_type: 'NIL',
      supplier_gstin: filerGstin,
      receiver_gstin: '',
      receiver_name: 'Nil/Exempt Supplies',
      invoice_number: `NIL-${index + 1}`,
      invoice_date: null,
      invoice_value: nilRated + exempted + nonGst,
      place_of_supply: stateValueToName(item.pos),
      reverse_charge: 'N',
      taxable_value: nilRated + exempted + nonGst,
      igst: 0,
      cgst: 0,
      sgst: 0,
      cess: 0,
      rate: 0,
      description: item.sply_ty || 'Nil/Exempt/Non-GST supplies',
      nil_rated: nilRated,
      exempted,
      non_gst: nonGst,
      raw_data: item,
    });
  });

  const hsnRows = Array.isArray(jsonData.hsn?.data)
    ? jsonData.hsn.data
    : (Array.isArray(jsonData.hsn) ? jsonData.hsn : []);
  hsnRows.forEach((item, index) => {
    const taxable = toAmount(item.txval);
    const igst = toAmount(item.iamt);
    const cgst = toAmount(item.camt);
    const sgst = toAmount(item.samt);
    const cess = toAmount(item.csamt);
    const hsnCode = item.hsn_sc || item.hsn || item.hsn_code || '';
    records.push({
      invoice_type: 'HSN',
      supplier_gstin: filerGstin,
      receiver_gstin: '',
      receiver_name: 'HSN Summary',
      invoice_number: `HSN-${hsnCode || index + 1}`,
      invoice_date: null,
      invoice_value: toAmount(item.val) || taxable + igst + cgst + sgst + cess,
      place_of_supply: '',
      reverse_charge: 'N',
      taxable_value: taxable,
      igst,
      cgst,
      sgst,
      cess,
      rate: toAmount(item.rt),
      hsn_code: hsnCode,
      description: item.desc || item.description || '',
      uqc: item.uqc || '',
      quantity: toAmount(item.qty || item.quantity),
      raw_data: item,
    });
  });
  
  return { records, returnPeriod, filerGstin, filingDate };
};

// Helper to normalize GSTR-1 B2B data
const normalizeGSTR1B2B = (data) => {
  return data.map((row) => ({
    receiver_gstin: row['GSTIN/UIN of Recipient'] || row['GSTIN'] || row['gstin'] || '',
    receiver_name:
      row['Receiver Name'] ||
      row['Trade/Legal Name'] ||
      row['Party Name'] ||
      row['GSTIN/UIN of Recipient'] ||
      row['GSTIN'] ||
      row['gstin'] ||
      '',
    invoice_number: row['Invoice Number'] || row['Invoice No'] || row['Inv No'] || '',
    invoice_date: row['Invoice Date'] || row['Inv Date'] || '',
    invoice_value: parseFloat(row['Invoice Value'] || row['Total Value'] || 0),
    place_of_supply: row['Place Of Supply'] || row['POS'] || '',
    reverse_charge: row['Reverse Charge'] || row['RC'] || 'N',
    taxable_value: parseFloat(row['Taxable Value'] || 0),
    igst: parseFloat(row['Integrated Tax'] || row['IGST'] || 0),
    cgst: parseFloat(row['Central Tax'] || row['CGST'] || 0),
    sgst: parseFloat(row['State/UT Tax'] || row['SGST'] || 0),
    cess: parseFloat(row['Cess'] || 0),
    rate: parseFloat(row['Rate'] || row['Tax Rate'] || 0),
    invoice_type: 'B2B',
  }));
};

// Helper to normalize GSTR-1 B2C data
const normalizeGSTR1B2C = (data) => {
  return data.map((row) => ({
    place_of_supply: row['Place Of Supply'] || row['POS'] || '',
    taxable_value: parseFloat(row['Taxable Value'] || 0),
    igst: parseFloat(row['Integrated Tax'] || row['IGST'] || 0),
    cgst: parseFloat(row['Central Tax'] || row['CGST'] || 0),
    sgst: parseFloat(row['State/UT Tax'] || row['SGST'] || 0),
    cess: parseFloat(row['Cess'] || 0),
    rate: parseFloat(row['Rate'] || row['Tax Rate'] || 0),
    invoice_type: 'B2C',
  }));
};

// Helper to normalize GSTR-1 CDNR data
const normalizeGSTR1CDNR = (data) => {
  return data.map((row) => ({
    receiver_gstin: row['GSTIN/UIN of Recipient'] || row['GSTIN'] || '',
    receiver_name: row['Receiver Name'] || row['GSTIN/UIN of Recipient'] || row['GSTIN'] || '',
    invoice_number: row['Note Number'] || row['Credit/Debit Note No'] || '',
    invoice_date: row['Note Date'] || '',
    invoice_value: parseFloat(row['Note Value'] || 0),
    place_of_supply: row['Place Of Supply'] || '',
    taxable_value: parseFloat(row['Taxable Value'] || 0),
    igst: parseFloat(row['Integrated Tax'] || row['IGST'] || 0),
    cgst: parseFloat(row['Central Tax'] || row['CGST'] || 0),
    sgst: parseFloat(row['State/UT Tax'] || row['SGST'] || 0),
    cess: parseFloat(row['Cess'] || 0),
    invoice_type: row['Note Type'] === 'C' ? 'CDNR-C' : 'CDNR-D',
    note_type: row['Note Type'] === 'C' ? 'Credit Note' : row['Note Type'] === 'D' ? 'Debit Note' : row['Note Type'] || '',
  }));
};

const normalizeGSTR1HSN = (data) => {
  return data.map((row, index) => {
    const taxable = toAmount(row['Taxable Value'] || row['Taxable value'] || row['Total Taxable Value']);
    const igst = toAmount(row['Integrated Tax'] || row['IGST']);
    const cgst = toAmount(row['Central Tax'] || row['CGST']);
    const sgst = toAmount(row['State/UT Tax'] || row['SGST']);
    const cess = toAmount(row['Cess']);
    const hsnCode = row['HSN Code'] || row['HSN'] || row['HSN/SAC'] || row['HSN/SAC Code'] || '';
    return {
      invoice_type: 'HSN',
      receiver_name: 'HSN Summary',
      invoice_number: `HSN-${hsnCode || index + 1}`,
      taxable_value: taxable,
      igst,
      cgst,
      sgst,
      cess,
      invoice_value: toAmount(row['Total Value'] || row['Invoice Value']) || taxable + igst + cgst + sgst + cess,
      rate: toAmount(row['Rate'] || row['Tax Rate']),
      hsn_code: hsnCode,
      description: row['Description'] || row['Goods Description'] || row['Item Description'] || '',
      uqc: row['UQC'] || row['Unit'] || '',
      quantity: toAmount(row['Quantity'] || row['Qty']),
    };
  });
};

const normalizeGSTR1Nil = (data) => {
  return data.map((row, index) => {
    const nilRated = toAmount(row['Nil Rated Supplies'] || row['Nil Rated'] || row['Nil Amount']);
    const exempted = toAmount(row['Exempted'] || row['Exempted Supplies'] || row['Exempted Amount']);
    const nonGst = toAmount(row['Non-GST'] || row['Non GST'] || row['Non-GST Supplies']);
    return {
      invoice_type: 'NIL',
      receiver_name: 'Nil/Exempt Supplies',
      invoice_number: `NIL-${index + 1}`,
      taxable_value: nilRated + exempted + nonGst,
      invoice_value: nilRated + exempted + nonGst,
      description: row['Description'] || row['Supply Type'] || 'Nil/Exempt/Non-GST supplies',
      nil_rated: nilRated,
      exempted,
      non_gst: nonGst,
    };
  });
};

const normalizeGSTR1AT = (data, invoiceType = 'AT') => {
  return data.map((row, index) => {
    const taxable = toAmount(row['Advance Amount'] || row['Gross Advance Received'] || row['Taxable Value']);
    const igst = toAmount(row['Integrated Tax'] || row['IGST']);
    const cgst = toAmount(row['Central Tax'] || row['CGST']);
    const sgst = toAmount(row['State/UT Tax'] || row['SGST']);
    const cess = toAmount(row['Cess']);
    return {
      invoice_type: invoiceType,
      receiver_name: invoiceType === 'AT' ? 'Advance Tax' : 'Advance Adjustment',
      invoice_number: `${invoiceType}-${index + 1}`,
      place_of_supply: row['Place Of Supply'] || row['POS'] || '',
      taxable_value: taxable,
      igst,
      cgst,
      sgst,
      cess,
      invoice_value: taxable + igst + cgst + sgst + cess,
      rate: toAmount(row['Rate'] || row['Tax Rate']),
    };
  });
};

const insertGstr1Record = async (db, {
  clientId,
  financialYearId,
  returnPeriod,
  record,
  filingDate = null,
  resolvedGstinId = null,
}) => {
  const fingerprint = buildGstr1Fingerprint(record);
  return db.query(
    `INSERT INTO gstr1_data (
      client_id, financial_year_id, return_period, invoice_type,
      receiver_gstin, receiver_name, invoice_number, invoice_date,
      invoice_value, place_of_supply, reverse_charge, taxable_value,
      igst, cgst, sgst, cess, rate, filing_date, arn, raw_data, gstin_id, fingerprint,
      note_type, hsn_code, description, uqc, quantity, nil_rated, exempted, non_gst
    ) VALUES (
      $1, $2, $3, $4, $5, $6, $7, $8,
      $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22,
      $23, $24, $25, $26, $27, $28, $29, $30
    )
    ON CONFLICT (client_id, financial_year_id, return_period, fingerprint)
    WHERE fingerprint IS NOT NULL
    DO NOTHING`,
    [
      clientId,
      financialYearId,
      returnPeriod,
      record.invoice_type || null,
      record.receiver_gstin || record.party_gstin || null,
      record.receiver_name || null,
      record.invoice_number || null,
      record.invoice_date || null,
      record.invoice_value || 0,
      record.place_of_supply || null,
      record.reverse_charge || 'N',
      record.taxable_value || 0,
      record.igst || 0,
      record.cgst || 0,
      record.sgst || 0,
      record.cess || 0,
      record.rate || 0,
      filingDate || record.filing_date || null,
      record.arn || null,
      JSON.stringify(record.raw_data || record),
      resolvedGstinId,
      fingerprint,
      record.note_type || null,
      record.hsn_code || null,
      record.description || null,
      record.uqc || null,
      record.quantity || 0,
      record.nil_rated || 0,
      record.exempted || 0,
      record.non_gst || 0,
    ]
  );
};

// Get GSTR-1 data for a client
router.get('/client/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { returnPeriod, financialYearId, start_date, end_date } = req.query;
    const requestedGstinInput = req.query.gstin_id || req.query.gstinId;
    const hasGstinScope = hasRequestedGstinScope(req, requestedGstinInput);
    const requestedGstinId = hasGstinScope
      ? await resolveGstinId(clientId, null, requestedGstinInput, req, { fallbackToPrimary: false })
      : null;
    if (!financialYearId) {
      return res.status(400).json({ success: false, message: 'Financial year is required.' });
    }
    const page = Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1);
    const requestedLimit = Number.parseInt(String(req.query.limit || '0'), 10) || 0;
    const limit = requestedLimit > 0 ? Math.min(1000, requestedLimit) : 0;
    const offset = limit > 0 ? (page - 1) * limit : 0;

    const periodDateExpr = `COALESCE(g.invoice_date, to_date(g.return_period, 'MMYYYY'))`;
    let query = `SELECT
        g.*,
        COALESCE(NULLIF(g.supplier_gstin, ''), NULLIF(cg.gstin, ''), NULLIF(c.gstin, '')) AS supplier_gstin_fallback,
        COALESCE(
          NULLIF(g.receiver_name, ''),
          NULLIF(g.raw_data->>'receiver_name', ''),
          NULLIF(g.raw_data->>'cname', ''),
          NULLIF(g.raw_data->>'party_name', ''),
          NULLIF(g.receiver_gstin, ''),
          NULLIF(g.party_gstin, ''),
          'Unregistered'
        ) AS receiver_name_fallback
      FROM gstr1_data g
      LEFT JOIN client_gstins cg ON cg.id = g.gstin_id
      LEFT JOIN clients c ON c.id = g.client_id
      WHERE g.client_id = $1`;
    const params = [clientId];

    params.push(financialYearId);
    query += ` AND (g.financial_year_id = $${params.length} OR g.financial_year_id IS NULL)`;

    if (hasGstinScope && requestedGstinId) {
      params.push(requestedGstinId);
      query += ` AND g.gstin_id = $${params.length}`;
    } else if (hasGstinScope) {
      query += ` AND 1 = 0`;
    }

    query += ` ORDER BY ${periodDateExpr} DESC NULLS LAST, invoice_date DESC`;

    const data = await pool.query(query, params);

    const rawRecords = data.rows.map((row) => {
      const supplierGstin =
        (typeof row.supplier_gstin === 'string' && row.supplier_gstin.trim()) ? row.supplier_gstin :
        (typeof row.supplier_gstin_fallback === 'string' && row.supplier_gstin_fallback.trim()) ? row.supplier_gstin_fallback :
        null;
      const receiverName =
        (typeof row.receiver_name === 'string' && row.receiver_name.trim()) ? row.receiver_name :
        (typeof row.receiver_name_fallback === 'string' && row.receiver_name_fallback.trim()) ? row.receiver_name_fallback :
        null;
      const { supplier_gstin_fallback, receiver_name_fallback, ...rest } = row;
      return {
        ...rest,
        supplier_gstin: supplierGstin,
        receiver_name: receiverName,
      };
    });

    const effectiveRecords = filterEffectiveGstr1Rows(
      buildEffectiveGstr1Rows(rawRecords),
      { returnPeriod, startDate: start_date, endDate: end_date }
    );
    const records = limit > 0 ? effectiveRecords.slice(offset, offset + limit) : effectiveRecords;
    const totalRecords = effectiveRecords.length;

    res.json({
      success: true,
      data: {
        records,
        summary: summarizeGstr1Rows(effectiveRecords),
        total: totalRecords,
        pagination: {
          page,
          limit: limit || totalRecords || records.length,
          totalRecords,
          totalPages: limit > 0 ? Math.max(1, Math.ceil(totalRecords / limit)) : 1,
        },
      },
    });
  } catch (error) {
    console.error('Get GSTR-1 error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Import GSTR-1 (Excel or JSON)
  router.post('/import', upload.single('file'), async (req, res) => {
    let uploadRecord;
    try {
      const { clientId, returnPeriod, financialYearId, gstinId: requestedGstinId } = req.body;
    
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'No file uploaded.' });
    }

    if (!clientId) {
      return res.status(400).json({
        success: false,
        message: 'Client ID is required.',
      });
    }

    if (!financialYearId) {
      return res.status(400).json({
        success: false,
        message: 'Financial year is required.',
      });
    }

    const financialYear = await loadFinancialYearById(pool, financialYearId);
    if (!financialYear) {
      return res.status(400).json({
        success: false,
        message: 'Invalid financial year.',
      });
    }

    uploadRecord = await createUploadRecord({
      clientId,
      financialYearId,
      userId: req.user?.id,
      uploadType: 'gstr1',
      returnPeriod: returnPeriod || null,
      file: req.file,
    });

    const filePath = req.file.path;
    const fileExt = path.extname(req.file.originalname).toLowerCase();
    
    let importedCount = 0;
    const errors = [];
    let finalReturnPeriod = returnPeriod;

    // Check if it's a JSON file (GST Portal format)
      if (fileExt === '.json') {
        // Parse JSON file
        const jsonContent = fs.readFileSync(filePath, 'utf8');
        const jsonData = JSON.parse(jsonContent);
        
        const { records, returnPeriod: jsonReturnPeriod, filerGstin, filingDate } = parseGSTR1Json(jsonData);
        const resolvedGstinId = await resolveGstinId(clientId, filerGstin, requestedGstinId, req);
      
      // Use return period from JSON if not provided
      if (!finalReturnPeriod && jsonReturnPeriod) {
        finalReturnPeriod = jsonReturnPeriod;
      }
      
      if (!finalReturnPeriod) {
        if (uploadRecord?.id) {
          await finalizeUpload(uploadRecord.id, {
            status: 'error',
            processed: 0,
            success: 0,
            failed: 1,
            errorMessage: 'Return period could not be determined from JSON.',
          });
        }
        return res.status(400).json({
          success: false,
          message: 'Return period could not be determined from the JSON file.',
        });
      }

      if (!isReturnPeriodInFinancialYear(finalReturnPeriod, financialYear)) {
        if (uploadRecord?.id) {
          await finalizeUpload(uploadRecord.id, {
            status: 'error',
            processed: 0,
            success: 0,
            failed: 1,
            errorMessage: `Return period ${finalReturnPeriod} is outside financial year ${financialYear.name}.`,
            returnPeriod: finalReturnPeriod,
          });
        }
        return res.status(400).json({
          success: false,
          message: `Return period ${finalReturnPeriod} is outside financial year ${financialYear.name}.`,
        });
      }
      
      // Import each record transactionally with idempotent upsert keys.
      await withDbTransaction(pool, async (db) => {
        for (const record of records) {
          try {
            const insertResult = await insertGstr1Record(db, {
              clientId,
              financialYearId,
              returnPeriod: finalReturnPeriod,
              record,
              filingDate,
              resolvedGstinId,
            });
            importedCount += insertResult.rowCount || 0;
          } catch (err) {
            errors.push({ row: record.invoice_number || record.invoice_type, error: err.message });
          }
        }
      });

      if (uploadRecord?.id) {
        await recordValidationErrors(uploadRecord.id, errors);
        await finalizeUpload(uploadRecord.id, {
          processed: importedCount + errors.length,
          success: importedCount,
          failed: errors.length,
          errorMessage: errors[0]?.error || null,
          returnPeriod: finalReturnPeriod,
        });
      }

      return res.json({
        success: true,
        message: `Imported ${importedCount} records from JSON.`,
        data: {
          imported: importedCount,
          errors: errors.length,
          errorDetails: errors.slice(0, 10),
          returnPeriod: finalReturnPeriod,
          filerGstin,
          filingDate,
          source: 'json',
        },
      });
    }
    
      // Handle Excel/CSV files (original logic)
      if (!returnPeriod) {
        if (uploadRecord?.id) {
          await finalizeUpload(uploadRecord.id, {
          status: 'error',
          processed: 0,
          success: 0,
          failed: 1,
          errorMessage: 'Return period is required for Excel imports.',
        });
      }
        return res.status(400).json({
          success: false,
          message: 'Return period is required for Excel imports.',
        });
      }

      if (!isReturnPeriodInFinancialYear(returnPeriod, financialYear)) {
        if (uploadRecord?.id) {
          await finalizeUpload(uploadRecord.id, {
            status: 'error',
            processed: 0,
            success: 0,
            failed: 1,
            errorMessage: `Return period ${returnPeriod} is outside financial year ${financialYear.name}.`,
            returnPeriod,
          });
        }
        return res.status(400).json({
          success: false,
          message: `Return period ${returnPeriod} is outside financial year ${financialYear.name}.`,
        });
      }

      const resolvedGstinId = await resolveGstinId(clientId, null, requestedGstinId, req);

    const sheets = parseExcelFile(filePath);

    // Process normalized sheets transactionally and idempotently.
    const b2bSheet = sheets['B2B'] || sheets['b2b'] || sheets['B2B Invoices'] || [];
    const b2cSheet = sheets['B2C'] || sheets['b2c'] || sheets['B2CL'] || sheets['B2CS'] || [];
    const cdnrSheet = sheets['CDNR'] || sheets['cdnr'] || sheets['Credit/Debit Notes'] || [];
    const hsnSheet = sheets['HSN'] || sheets['hsn'] || sheets['HSN Summary'] || [];
    const nilSheet = sheets['NIL'] || sheets['Nil Rated'] || sheets['Nil Rated Supplies'] || [];
    const atSheet = sheets['AT'] || sheets['Advance Tax'] || sheets['Advances'] || [];
    const atAdjSheet = sheets['ATADJ'] || sheets['TXPD'] || sheets['Advance Adjustment'] || [];
    const b2bData = b2bSheet.length > 0 ? normalizeGSTR1B2B(b2bSheet) : [];
    const b2cData = b2cSheet.length > 0 ? normalizeGSTR1B2C(b2cSheet) : [];
    const cdnrData = cdnrSheet.length > 0 ? normalizeGSTR1CDNR(cdnrSheet) : [];
    const hsnData = hsnSheet.length > 0 ? normalizeGSTR1HSN(hsnSheet) : [];
    const nilData = nilSheet.length > 0 ? normalizeGSTR1Nil(nilSheet) : [];
    const atData = atSheet.length > 0 ? normalizeGSTR1AT(atSheet, 'AT') : [];
    const atAdjData = atAdjSheet.length > 0 ? normalizeGSTR1AT(atAdjSheet, 'ATADJ') : [];

    await withDbTransaction(pool, async (db) => {
      for (const record of b2bData) {
        try {
          const insertResult = await insertGstr1Record(db, {
            clientId,
            financialYearId,
            returnPeriod,
            record,
            resolvedGstinId,
          });
          importedCount += insertResult.rowCount || 0;
        } catch (err) {
          errors.push({ row: record.invoice_number, error: err.message });
        }
      }

      for (const record of b2cData) {
        try {
          const insertResult = await insertGstr1Record(db, {
            clientId,
            financialYearId,
            returnPeriod,
            record,
            resolvedGstinId,
          });
          importedCount += insertResult.rowCount || 0;
        } catch (err) {
          errors.push({ row: 'B2C', error: err.message });
        }
      }

      for (const record of cdnrData) {
        try {
          const insertResult = await insertGstr1Record(db, {
            clientId,
            financialYearId,
            returnPeriod,
            record,
            resolvedGstinId,
          });
          importedCount += insertResult.rowCount || 0;
        } catch (err) {
          errors.push({ row: record.invoice_number, error: err.message });
        }
      }

      for (const record of [...hsnData, ...nilData, ...atData, ...atAdjData]) {
        try {
          const insertResult = await insertGstr1Record(db, {
            clientId,
            financialYearId,
            returnPeriod,
            record,
            resolvedGstinId,
          });
          importedCount += insertResult.rowCount || 0;
        } catch (err) {
          errors.push({ row: record.invoice_number || record.invoice_type, error: err.message });
        }
      }
    });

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
      message: `Imported ${importedCount} records.`,
      data: {
        imported: importedCount,
        errors: errors.length,
        errorDetails: errors.slice(0, 10), // Return first 10 errors
      },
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
    console.error('Import GSTR-1 error:', error);
    res.status(500).json({ success: false, message: 'Server error during import.' });
  } finally {
    safeUnlink(req.file?.path);
  }
});

// Update GSTR-1 filing info (ARN / filing date) for a period
router.put('/filing/:clientId/:returnPeriod', async (req, res) => {
  try {
    const { clientId, returnPeriod } = req.params;
    const { financialYearId } = req.body;
    const updates = [];
    const values = [];

    const hasArn = Object.prototype.hasOwnProperty.call(req.body, 'arn');
    const hasFilingDate = Object.prototype.hasOwnProperty.call(req.body, 'filingDate');

    if (hasArn) {
      const arn = (req.body.arn || '').toString().trim();
      updates.push(`arn = $${updates.length + 1}`);
      values.push(arn || null);
    }

    if (hasFilingDate) {
      const raw = (req.body.filingDate || '').toString().trim();
      let normalized = null;
      if (raw) {
        if (/^\d{2}-\d{2}-\d{4}$/.test(raw)) {
          normalized = parseGSTDate(raw);
        } else if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
          normalized = raw;
        }
      }
      updates.push(`filing_date = $${updates.length + 1}`);
      values.push(normalized);
    }

    if (updates.length === 0) {
      return res.status(400).json({ success: false, message: 'No fields to update.' });
    }

    values.push(clientId, returnPeriod);
    let query = `UPDATE gstr1_data SET ${updates.join(', ')} WHERE client_id = $${values.length - 1} AND return_period = $${values.length}`;

    if (financialYearId) {
      values.push(financialYearId);
      query += ` AND financial_year_id = $${values.length}`;
    }

    const result = await pool.query(query, values);

    res.json({
      success: true,
      updated: result.rowCount,
      message: result.rowCount > 0 ? 'GSTR-1 filing info updated.' : 'No GSTR-1 records found for the period.',
    });
  } catch (error) {
    console.error('Update GSTR-1 filing error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Delete GSTR-1 data for a period
router.delete('/client/:clientId/period/:returnPeriod', async (req, res) => {
  try {
    const { clientId, returnPeriod } = req.params;
    const { financialYearId } = req.query;
    const requestedGstinInput = req.query.gstin_id || req.query.gstinId;
    const hasGstinScope = hasRequestedGstinScope(req, requestedGstinInput);
    const requestedGstinId = hasGstinScope
      ? await resolveGstinId(clientId, null, requestedGstinInput, req, { fallbackToPrimary: false })
      : null;

    if (!returnPeriod) {
      return res.status(400).json({
        success: false,
        message: 'Return period is required.',
      });
    }

    let query = 'DELETE FROM gstr1_data WHERE client_id = $1 AND return_period = $2';
    const params = [clientId, returnPeriod];

    if (financialYearId) {
      params.push(financialYearId);
      query += ` AND financial_year_id = $${params.length}`;
    }

    if (hasGstinScope && requestedGstinId) {
      params.push(requestedGstinId);
      query += ` AND gstin_id = $${params.length}`;
    } else if (hasGstinScope) {
      query += ` AND 1 = 0`;
    }

    const result = await pool.query(query, params);

    res.json({ success: true, message: `Deleted ${result.rowCount} GSTR-1 records.` });
  } catch (error) {
    console.error('Delete GSTR-1 error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

module.exports = router;
module.exports._internals = {
  parseGSTR1Json,
  parseExcelFile,
  normalizeGSTR1B2B,
  normalizeGSTR1B2C,
  normalizeGSTR1CDNR,
  normalizeGSTR1HSN,
  normalizeGSTR1Nil,
  normalizeGSTR1AT,
  insertGstr1Record,
  buildGstr1Fingerprint,
  resolveGstinId,
};

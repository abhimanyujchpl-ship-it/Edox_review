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
  appendGstinIdScope,
  hasRequestedGstinScope,
  resolveGstinId,
  resolveGstinScope,
} = require('../utils/gstinScope');

const router = express.Router();
router.use(authMiddleware);
router.use(enforceClientAccess());

// Column guarantees are now handled by centralized schema migrations during server startup.

const buildGstr2bFingerprint = (record) =>
  createFingerprint([
    record.document_type,
    record.supplier_gstin,
    record.invoice_number,
    record.invoice_date || '',
    record.taxable_value || 0,
    record.igst || 0,
    record.cgst || 0,
    record.sgst || 0,
    record.cess || 0,
    record.invoice_value || 0,
    record.note_number || '',
  ]);

// State code to state name mapping
const stateCodeToName = {
  '01': 'Jammu & Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab',
  '04': 'Chandigarh', '05': 'Uttarakhand', '06': 'Haryana', '07': 'Delhi',
  '08': 'Rajasthan', '09': 'Uttar Pradesh', '10': 'Bihar', '11': 'Sikkim',
  '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur', '15': 'Mizoram',
  '16': 'Tripura', '17': 'Meghalaya', '18': 'Assam', '19': 'West Bengal',
  '20': 'Jharkhand', '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh',
  '24': 'Gujarat', '26': 'Dadra & Nagar Haveli and Daman & Diu', '27': 'Maharashtra',
  '28': 'Andhra Pradesh (Old)', '29': 'Karnataka', '30': 'Goa', '31': 'Lakshadweep',
  '32': 'Kerala', '33': 'Tamil Nadu', '34': 'Puducherry', '35': 'Andaman & Nicobar',
  '36': 'Telangana', '37': 'Andhra Pradesh', '38': 'Ladakh', '97': 'Other Territory',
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
    const allowedTypes = ['.xlsx', '.xls', '.csv', '.json'];
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowedTypes.includes(ext)) {
      cb(null, true);
    } else {
      cb(new Error('Only Excel, CSV and JSON files are allowed'));
    }
  },
  limits: { fileSize: 50 * 1024 * 1024 },
});

// Parse date formats (timezone-safe, IST-friendly)
const parseDate = (dateStr) => {
  if (!dateStr) return null;

  // Excel serial number - use xlsx library's correct conversion
  if (typeof dateStr === 'number' && Number.isFinite(dateStr)) {
    const parsed = xlsx.SSF.parse_date_code(dateStr);
    if (parsed && parsed.y && parsed.m && parsed.d) {
      return `${parsed.y}-${String(parsed.m).padStart(2, '0')}-${String(parsed.d).padStart(2, '0')}`;
    }
    return null;
  }

  // JS Date object from xlsx/csv: use LOCAL components to preserve calendar date
  // When xlsx reads "29-Apr-2025", it creates a Date at midnight local time.
  // Using UTC methods would shift it back a day due to timezone offset.
  if (dateStr instanceof Date && !Number.isNaN(dateStr.getTime())) {
    const y = dateStr.getFullYear();
    const m = String(dateStr.getMonth() + 1).padStart(2, '0');
    const d = String(dateStr.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  const s = String(dateStr).trim();
  if (!s) return null;
  const base = s.split(' ')[0]; // drop time part if present

  // ISO-like yyyy-mm-dd
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(base);
  if (iso) {
    const [, y, m, d] = iso;
    return `${y}-${m}-${d}`;
  }

  // DD-MM-YYYY
  const dmyDash = /^(\d{1,2})-(\d{1,2})-(\d{2,4})$/.exec(base);
  if (dmyDash) {
    const [, d, m, yRaw] = dmyDash;
    const yNum = yRaw.length === 2 ? (Number(yRaw) >= 50 ? `19${yRaw}` : `20${yRaw}`) : yRaw;
    return `${yNum}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }

  // DD/MM/YYYY
  const dmySlash = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(base);
  if (dmySlash) {
    const [, d, m, yRaw] = dmySlash;
    const yNum = yRaw.length === 2 ? (Number(yRaw) >= 50 ? `19${yRaw}` : `20${yRaw}`) : yRaw;
    return `${yNum}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }

  // DD-MMM-YYYY (e.g., 29-Apr-2025)
  const dmmmy = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(base);
  if (dmmmy) {
    const [, d, mon, y] = dmmmy;
    const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
    const idx = months.indexOf(mon.toLowerCase());
    if (idx >= 0) {
      return `${y}-${String(idx + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  // Fallback: native parse then LOCAL components (not UTC)
  const parsed = new Date(base);
  if (!Number.isNaN(parsed.getTime())) {
    const y = parsed.getFullYear();
    const m = String(parsed.getMonth() + 1).padStart(2, '0');
    const d = String(parsed.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  return null;
};

// Parse GSTR-2B JSON from GST Portal
const parseGSTR2BJson = (jsonData) => {
  const records = [];
  const data = jsonData.data || jsonData;
  const returnPeriod = data.rtnprd || '';
  const gstin = data.gstin || '';
  const generatedDate = parseDate(data.gendt);
  const resolveImsStatus = (source) => {
    if (!source || typeof source !== 'object') return null;
    const raw =
      source.imsStatus ??
      source.ims_status ??
      source.imsstatus ??
      source.imsSts ??
      source.ims_sts ??
      source.actionStatus ??
      source.action_status ??
      source.action;
    const value = String(raw || '').trim();
    return value || null;
  };

  // Helper to process B2B invoices
  const processB2BInvoices = (suppliers, documentType, isRejected = false) => {
    if (!suppliers || !Array.isArray(suppliers)) return;
    
    for (const supplier of suppliers) {
      const supplierGstin = supplier.ctin || '';
      const tradeName = supplier.trdnm || '';
      const supplierFilingPeriod = supplier.supprd || '';
      const supplierFilingDate = parseDate(supplier.supfildt);
      
      const invoices = supplier.inv || [];
      for (const inv of invoices) {
        records.push({
          document_type: documentType,
          is_rejected: isRejected,
          supplier_gstin: supplierGstin,
          trade_name: tradeName,
          supplier_name: tradeName,
          supplier_filing_period: supplierFilingPeriod,
          supplier_filing_date: supplierFilingDate,
          invoice_number: inv.inum || '',
          invoice_date: parseDate(inv.dt),
          invoice_value: parseFloat(inv.val || 0),
          place_of_supply: stateCodeToName[inv.pos] || inv.pos || '',
          reverse_charge: inv.rev || 'N',
          taxable_value: parseFloat(inv.txval || 0),
          igst: parseFloat(inv.igst || 0),
          cgst: parseFloat(inv.cgst || 0),
          sgst: parseFloat(inv.sgst || 0),
          cess: parseFloat(inv.cess || 0),
          itc_availability: inv.itcavl || 'Y',
          reason: inv.rsn || '',
          irn: inv.irn || null,
          irn_date: parseDate(inv.irngendate),
          source_type: inv.srctyp || 'GSTR-1',
          ims_status: resolveImsStatus(inv),
          raw_data: inv,
        });
      }
    }
  };

  // Helper to process Credit/Debit Notes
  const processCDNR = (suppliers, documentType, isRejected = false) => {
    if (!suppliers || !Array.isArray(suppliers)) return;
    
    for (const supplier of suppliers) {
      const supplierGstin = supplier.ctin || '';
      const tradeName = supplier.trdnm || '';
      const supplierFilingPeriod = supplier.supprd || '';
      const supplierFilingDate = parseDate(supplier.supfildt);
      
      const notes = supplier.nt || [];
      for (const nt of notes) {
        records.push({
          document_type: documentType,
          is_rejected: isRejected,
          supplier_gstin: supplierGstin,
          trade_name: tradeName,
          supplier_name: tradeName,
          supplier_filing_period: supplierFilingPeriod,
          supplier_filing_date: supplierFilingDate,
          note_type: nt.ntty || (nt.typ === 'C' ? 'Credit Note' : 'Debit Note'),
          note_number: nt.nt_num || nt.ntnum || '',
          note_date: parseDate(nt.nt_dt || nt.ntdt),
          invoice_number: nt.nt_num || nt.ntnum || '',
          invoice_date: parseDate(nt.nt_dt || nt.ntdt),
          invoice_value: parseFloat(nt.val || 0),
          place_of_supply: stateCodeToName[nt.pos] || nt.pos || '',
          reverse_charge: nt.rev || 'N',
          taxable_value: parseFloat(nt.txval || 0),
          igst: parseFloat(nt.igst || 0),
          cgst: parseFloat(nt.cgst || 0),
          sgst: parseFloat(nt.sgst || 0),
          cess: parseFloat(nt.cess || 0),
          itc_availability: nt.itcavl || 'Y',
          reason: nt.rsn || '',
          original_invoice_number: nt.inum || '',
          original_invoice_date: parseDate(nt.idt),
          ims_status: resolveImsStatus(nt),
          raw_data: nt,
        });
      }
    }
  };

  // Helper to process ISD documents
  const processISD = (suppliers, documentType, isRejected = false) => {
    if (!suppliers || !Array.isArray(suppliers)) return;
    
    for (const supplier of suppliers) {
      const supplierGstin = supplier.ctin || '';
      const tradeName = supplier.trdnm || '';
      
      const docs = supplier.doclist || [];
      for (const doc of docs) {
        records.push({
          document_type: documentType,
          is_rejected: isRejected,
          supplier_gstin: supplierGstin,
          trade_name: tradeName,
          supplier_name: tradeName,
          isd_doc_type: doc.isd_docty || '',
          isd_doc_number: doc.docnum || '',
          isd_doc_date: parseDate(doc.docdt),
          invoice_number: doc.docnum || '',
          invoice_date: parseDate(doc.docdt),
          invoice_value: parseFloat(doc.val || 0),
          taxable_value: parseFloat(doc.txval || 0),
          igst: parseFloat(doc.igst || 0),
          cgst: parseFloat(doc.cgst || 0),
          sgst: parseFloat(doc.sgst || 0),
          cess: parseFloat(doc.cess || 0),
          itc_availability: doc.itcavl || 'Y',
          ims_status: resolveImsStatus(doc),
          raw_data: doc,
        });
      }
    }
  };

  // Helper to process Import of Goods
  const processIMPG = (imports, documentType, isRejected = false) => {
    if (!imports || !Array.isArray(imports)) return;
    
    for (const imp of imports) {
      records.push({
        document_type: documentType,
        is_rejected: isRejected,
        port_code: imp.portcd || '',
        boe_number: imp.benum || '',
        boe_date: parseDate(imp.bedt),
        invoice_number: imp.benum || '',
        invoice_date: parseDate(imp.bedt),
        invoice_value: parseFloat(imp.txval || 0),
        taxable_value: parseFloat(imp.txval || 0),
        igst: parseFloat(imp.igst || 0),
        cgst: 0,
        sgst: 0,
        cess: parseFloat(imp.cess || 0),
        itc_availability: imp.itcavl || 'Y',
        ims_status: resolveImsStatus(imp),
        raw_data: imp,
      });
    }
  };

  // Process docdata (main ITC available data)
  if (data.docdata) {
    const docdata = data.docdata;
    processB2BInvoices(docdata.b2b, 'B2B', false);
    processB2BInvoices(docdata.b2ba, 'B2BA', false);
    processCDNR(docdata.cdnr, 'CDNR', false);
    processCDNR(docdata.cdnra, 'CDNRA', false);
    processB2BInvoices(docdata.eco, 'ECO', false);
    processB2BInvoices(docdata.ecoa, 'ECOA', false);
    processISD(docdata.isd, 'ISD', false);
    processISD(docdata.isda, 'ISDA', false);
    processIMPG(docdata.impg, 'IMPG', false);
    processIMPG(docdata.impga, 'IMPGA', false);
    processB2BInvoices(docdata.impgsez, 'IMPGSEZ', false);
    processB2BInvoices(docdata.impgseza, 'IMPGSEZA', false);
  }

  // Process docRejdata (Rejected documents)
  if (data.docRejdata) {
    const rejData = data.docRejdata;
    processB2BInvoices(rejData.b2b, 'B2B', true);
    processB2BInvoices(rejData.b2ba, 'B2BA', true);
    processCDNR(rejData.cdnr, 'CDNR', true);
    processCDNR(rejData.cdnra, 'CDNRA', true);
    processB2BInvoices(rejData.eco, 'ECO', true);
    processB2BInvoices(rejData.ecoa, 'ECOA', true);
    processISD(rejData.isd, 'ISD', true);
    processISD(rejData.isda, 'ISDA', true);
  }

  // Process ITC Reversal data
  if (data.itcRev) {
    processB2BInvoices(data.itcRev.b2b, 'B2B-ITCR', false);
    processB2BInvoices(data.itcRev.b2ba, 'B2BA-ITCR', false);
  }

  return { records, returnPeriod, gstin, generatedDate };
};

// Parse Excel file with proper handling of GST Portal format
// Do NOT use cellDates: true - it creates incorrect Date objects
const parseExcelGSTR2B = (filePath) => {
  const workbook = xlsx.readFile(filePath);
  const records = [];

  const extractGeneratedDate = () => {
    const sheetName = Object.keys(workbook.Sheets).find(
      (n) => n.toLowerCase().replace(/\s+/g, '') === 'readme'
    );
    const sheet = sheetName ? workbook.Sheets[sheetName] : null;
    if (!sheet) return null;

    // Common location: A9 = "Date of generation", C9 = value
    const direct = sheet['C9']?.v;
    if (direct) return parseDate(direct);

    // Fallback: search for the label and read column C on same row
    for (const key of Object.keys(sheet)) {
      if (key.startsWith('!')) continue;
      const cell = sheet[key];
      if (typeof cell?.v === 'string' && cell.v.toLowerCase().includes('date of generation')) {
        const row = key.replace(/[A-Z]/g, '');
        const candidate = sheet[`C${row}`]?.v || sheet[`B${row}`]?.v || sheet[`D${row}`]?.v;
        return parseDate(candidate);
      }
    }
    return null;
  };

  const generatedDate = extractGeneratedDate();
  
  // Sheet name to document type mapping
  const sheetConfigs = {
    'B2B': { docType: 'B2B', rejected: false, type: 'b2b', startRow: 6 },
    'B2BA': { docType: 'B2BA', rejected: false, type: 'b2b', startRow: 6 },
    'B2B-CDNR': { docType: 'CDNR', rejected: false, type: 'cdnr', startRow: 6 },
    'B2B-CDNRA': { docType: 'CDNRA', rejected: false, type: 'cdnr', startRow: 6 },
    'ECO': { docType: 'ECO', rejected: false, type: 'b2b', startRow: 6 },
    'ECOA': { docType: 'ECOA', rejected: false, type: 'b2b', startRow: 6 },
    'ISD': { docType: 'ISD', rejected: false, type: 'isd', startRow: 6 },
    'ISDA': { docType: 'ISDA', rejected: false, type: 'isd', startRow: 6 },
    'IMPG': { docType: 'IMPG', rejected: false, type: 'impg', startRow: 6 },
    'IMPGA': { docType: 'IMPGA', rejected: false, type: 'impg', startRow: 6 },
    'IMPGSEZ': { docType: 'IMPGSEZ', rejected: false, type: 'impgsez', startRow: 6 },
    'IMPGSEZA': { docType: 'IMPGSEZA', rejected: false, type: 'impgsez', startRow: 6 },
    'B2B (ITC Reversal)': { docType: 'B2B-ITCR', rejected: false, type: 'b2b', startRow: 6 },
    'B2BA (ITC Reversal)': { docType: 'B2BA-ITCR', rejected: false, type: 'b2b', startRow: 6 },
    'B2B-DNR': { docType: 'DNR', rejected: false, type: 'cdnr', startRow: 6 },
    'B2B-DNRA': { docType: 'DNRA', rejected: false, type: 'cdnr', startRow: 6 },
    'B2B(Rejected)': { docType: 'B2B', rejected: true, type: 'b2b', startRow: 6 },
    'B2BA(Rejected)': { docType: 'B2BA', rejected: true, type: 'b2b', startRow: 6 },
    'B2B-CDNR(Rejected)': { docType: 'CDNR', rejected: true, type: 'cdnr', startRow: 6 },
    'B2B-CDNRA(Rejected)': { docType: 'CDNRA', rejected: true, type: 'cdnr', startRow: 6 },
    'ECO(Rejected)': { docType: 'ECO', rejected: true, type: 'b2b', startRow: 6 },
    'ECOA(Rejected)': { docType: 'ECOA', rejected: true, type: 'b2b', startRow: 6 },
    'ISD(Rejected)': { docType: 'ISD', rejected: true, type: 'isd', startRow: 6 },
    'ISDA(Rejected)': { docType: 'ISDA', rejected: true, type: 'isd', startRow: 6 },
  };

  for (const sheetName of workbook.SheetNames) {
    const config = sheetConfigs[sheetName];
    if (!config) continue;
    
    const sheet = workbook.Sheets[sheetName];
    const rawData = xlsx.utils.sheet_to_json(sheet, { header: 1, defval: '' });
    
    // Skip header rows and process data rows
    for (let i = config.startRow; i < rawData.length; i++) {
      const row = rawData[i];
      if (!row || row.length === 0 || !row[0]) continue;
      
      let record = {
        document_type: config.docType,
        is_rejected: config.rejected,
      };
      
      if (config.type === 'b2b') {
        // B2B format: GSTIN, Trade Name, Invoice Number, Invoice Type, Invoice Date, Invoice Value, POS, Reverse Charge, Taxable Value, IGST, CGST, SGST, CESS
        record = {
          ...record,
          supplier_gstin: String(row[0] || ''),
          trade_name: String(row[1] || ''),
          supplier_name: String(row[1] || ''),
          invoice_number: String(row[2] || ''),
          invoice_type: String(row[3] || ''),
          invoice_date: parseDate(row[4]),
          invoice_value: parseFloat(row[5] || 0),
          place_of_supply: String(row[6] || ''),
          reverse_charge: String(row[7] || 'N'),
          taxable_value: parseFloat(row[8] || 0),
          igst: parseFloat(row[9] || 0),
          cgst: parseFloat(row[10] || 0),
          sgst: parseFloat(row[11] || 0),
          cess: parseFloat(row[12] || 0),
        };
      } else if (config.type === 'cdnr') {
        // CDNR format: GSTIN, Trade Name, Note Number, Note Type, Note Supply Type, Note Date, Note Value, POS, Reverse Charge, Taxable Value, IGST, CGST, SGST, CESS
        record = {
          ...record,
          supplier_gstin: String(row[0] || ''),
          trade_name: String(row[1] || ''),
          supplier_name: String(row[1] || ''),
          note_number: String(row[2] || ''),
          note_type: String(row[3] || ''),
          invoice_number: String(row[2] || ''),
          note_date: parseDate(row[5]),
          invoice_date: parseDate(row[5]),
          invoice_value: parseFloat(row[6] || 0),
          place_of_supply: String(row[7] || ''),
          reverse_charge: String(row[8] || 'N'),
          taxable_value: parseFloat(row[9] || 0),
          igst: parseFloat(row[10] || 0),
          cgst: parseFloat(row[11] || 0),
          sgst: parseFloat(row[12] || 0),
          cess: parseFloat(row[13] || 0),
        };
      } else if (config.type === 'isd') {
        // ISD format: GSTIN, Trade Name, Doc Type, Doc Number, Doc Date, Original Invoice Number, Original Invoice Date, IGST, CGST, SGST
        record = {
          ...record,
          supplier_gstin: String(row[0] || ''),
          trade_name: String(row[1] || ''),
          supplier_name: String(row[1] || ''),
          isd_doc_type: String(row[2] || ''),
          isd_doc_number: String(row[3] || ''),
          invoice_number: String(row[3] || ''),
          isd_doc_date: parseDate(row[4]),
          invoice_date: parseDate(row[4]),
          original_invoice_number: String(row[5] || ''),
          original_invoice_date: parseDate(row[6]),
          igst: parseFloat(row[7] || 0),
          cgst: parseFloat(row[8] || 0),
          sgst: parseFloat(row[9] || 0),
          taxable_value: 0,
          invoice_value: 0,
        };
      } else if (config.type === 'impg') {
        // IMPG format: ICEGATE Ref Date, Port Code, BOE Number, BOE Date, Taxable Value, IGST, CESS
        record = {
          ...record,
          port_code: String(row[1] || ''),
          boe_number: String(row[2] || ''),
          invoice_number: String(row[2] || ''),
          boe_date: parseDate(row[3]),
          invoice_date: parseDate(row[3]),
          taxable_value: parseFloat(row[4] || 0),
          invoice_value: parseFloat(row[4] || 0),
          igst: parseFloat(row[5] || 0),
          cess: parseFloat(row[6] || 0),
          cgst: 0,
          sgst: 0,
        };
      } else if (config.type === 'impgsez') {
        // IMPGSEZ format: GSTIN of SEZ, Trade Name, BOE Number, BOE Date, Taxable Value, IGST, CESS
        record = {
          ...record,
          supplier_gstin: String(row[0] || ''),
          trade_name: String(row[1] || ''),
          supplier_name: String(row[1] || ''),
          boe_number: String(row[2] || ''),
          invoice_number: String(row[2] || ''),
          boe_date: parseDate(row[3]),
          invoice_date: parseDate(row[3]),
          taxable_value: parseFloat(row[4] || 0),
          invoice_value: parseFloat(row[4] || 0),
          igst: parseFloat(row[5] || 0),
          cess: parseFloat(row[6] || 0),
          cgst: 0,
          sgst: 0,
        };
      }
      
      // Only add if we have meaningful data
      if (record.supplier_gstin || record.invoice_number || record.boe_number) {
        records.push(record);
      }
    }
  }
  
  return { records, generatedDate };
};

// Get GSTR-2B data for a client
router.get('/client/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { returnPeriod, financialYearId, document_type, is_rejected, start_date, end_date } = req.query;
    if (!financialYearId) {
      return res.status(400).json({ success: false, message: 'Financial year is required.' });
    }
    const page = Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1);
    const requestedLimit = Number.parseInt(String(req.query.limit || '0'), 10) || 0;
    const limit = requestedLimit > 0 ? Math.min(1000, requestedLimit) : 0;
    const offset = limit > 0 ? (page - 1) * limit : 0;
    const periodDateExpr = `COALESCE(invoice_date, to_date(return_period, 'MMYYYY'))`;
    const gstinScope = await resolveGstinScope(pool, clientId, req, { fallbackToPrimary: false });

    let query = `SELECT * FROM gstr2b_data WHERE client_id = $1`;
    const params = [clientId];

    if (returnPeriod) {
      params.push(returnPeriod);
      query += ` AND return_period = $${params.length}`;
    }

    if (start_date) {
      params.push(start_date);
      query += ` AND ${periodDateExpr} >= $${params.length}::date`;
    }

    if (end_date) {
      params.push(end_date);
      query += ` AND ${periodDateExpr} <= $${params.length}::date`;
    }

    params.push(financialYearId);
    query += ` AND financial_year_id = $${params.length}`;

    if (document_type) {
      params.push(document_type);
      query += ` AND document_type = $${params.length}`;
    }

    if (is_rejected !== undefined) {
      params.push(is_rejected === 'true');
      query += ` AND is_rejected = $${params.length}`;
    }

    query = appendGstinIdScope(query, params, gstinScope);

    query += ` ORDER BY document_type, ${periodDateExpr} DESC NULLS LAST`;
    if (limit > 0) {
      params.push(limit);
      params.push(offset);
      query += ` LIMIT $${params.length - 1} OFFSET $${params.length}`;
    }

    // Build summary query with same filters
    let summaryQuery = `SELECT 
        document_type,
        is_rejected,
        COUNT(*) as count,
        SUM(taxable_value) as total_taxable,
        SUM(igst) as total_igst,
        SUM(cgst) as total_cgst,
        SUM(sgst) as total_sgst,
        SUM(cess) as total_cess
       FROM gstr2b_data 
       WHERE client_id = $1`;
    const summaryParams = [clientId];

    if (returnPeriod) {
      summaryParams.push(returnPeriod);
      summaryQuery += ` AND return_period = $${summaryParams.length}`;
    }

    if (start_date) {
      summaryParams.push(start_date);
      summaryQuery += ` AND ${periodDateExpr} >= $${summaryParams.length}::date`;
    }

    if (end_date) {
      summaryParams.push(end_date);
      summaryQuery += ` AND ${periodDateExpr} <= $${summaryParams.length}::date`;
    }

    summaryParams.push(financialYearId);
    summaryQuery += ` AND financial_year_id = $${summaryParams.length}`;

    summaryQuery = appendGstinIdScope(summaryQuery, summaryParams, gstinScope);

    summaryQuery += ` GROUP BY document_type, is_rejected ORDER BY document_type`;

    let countQuery = `SELECT COUNT(*)::int AS total FROM gstr2b_data WHERE client_id = $1`;
    const countParams = [clientId];
    if (returnPeriod) {
      countParams.push(returnPeriod);
      countQuery += ` AND return_period = $${countParams.length}`;
    }
    if (start_date) {
      countParams.push(start_date);
      countQuery += ` AND ${periodDateExpr} >= $${countParams.length}::date`;
    }
    if (end_date) {
      countParams.push(end_date);
      countQuery += ` AND ${periodDateExpr} <= $${countParams.length}::date`;
    }
    countParams.push(financialYearId);
    countQuery += ` AND financial_year_id = $${countParams.length}`;
    if (document_type) {
      countParams.push(document_type);
      countQuery += ` AND document_type = $${countParams.length}`;
    }
    if (is_rejected !== undefined) {
      countParams.push(is_rejected === 'true');
      countQuery += ` AND is_rejected = $${countParams.length}`;
    }

    countQuery = appendGstinIdScope(countQuery, countParams, gstinScope);

    // Run data/summary/count queries in parallel
    const [data, summary, countResult] = await Promise.all([
      pool.query(query, params),
      pool.query(summaryQuery, summaryParams),
      pool.query(countQuery, countParams),
    ]);
    const totalRecords = Number(data.rowCount != null && limit === 0 ? data.rowCount : countResult.rows[0]?.total || 0);

    res.json({
      success: true,
      data: {
        records: data.rows,
        summary: summary.rows,
        total: totalRecords,
        pagination: {
          page,
          limit: limit || totalRecords || data.rows.length,
          totalRecords,
          totalPages: limit > 0 ? Math.max(1, Math.ceil(totalRecords / limit)) : 1,
        },
      },
    });
  } catch (error) {
    console.error('Get GSTR-2B error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Import GSTR-2B (JSON or Excel)
router.post('/import', upload.single('file'), async (req, res) => {
  let uploadRecord;
  try {
    const { clientId, returnPeriod, financialYearId, gstinId: requestedGstinId } = req.body;
    const requestedUploadType = String(req.body?.uploadType || '').trim().toLowerCase();
    const uploadType = requestedUploadType === 'ims' ? 'ims' : 'gstr2b';
    
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'No file uploaded.' });
    }

    if (!clientId) {
      return res.status(400).json({ success: false, message: 'Client ID is required.' });
    }

    if (!financialYearId) {
      return res.status(400).json({ success: false, message: 'Financial year is required.' });
    }

    const financialYear = await loadFinancialYearById(pool, financialYearId);
    if (!financialYear) {
      return res.status(400).json({ success: false, message: 'Invalid financial year.' });
    }

    uploadRecord = await createUploadRecord({
      clientId,
      financialYearId,
      userId: req.user?.id,
      uploadType,
      returnPeriod: returnPeriod || null,
      file: req.file,
    });

    const filePath = req.file.path;
    const fileExt = path.extname(req.file.originalname).toLowerCase();
    
    let importedCount = 0;
    const errors = [];
    let detectedReturnPeriod = returnPeriod;
    let source = 'excel';
    let records = [];
    let generatedDate = null;
    let resolvedGstinId = await resolveGstinId(pool, clientId, null, requestedGstinId, req);

    // Check if JSON file
    if (fileExt === '.json') {
      source = 'json';
      const jsonContent = fs.readFileSync(filePath, 'utf-8');
      const jsonData = JSON.parse(jsonContent);
      
      const parsed = parseGSTR2BJson(jsonData);
      detectedReturnPeriod = parsed.returnPeriod || returnPeriod;
      records = parsed.records;
      generatedDate = parsed.generatedDate || null;
      resolvedGstinId = await resolveGstinId(pool, clientId, parsed.gstin, requestedGstinId, req);
      
      if (!detectedReturnPeriod) {
        if (uploadRecord?.id) {
          await finalizeUpload(uploadRecord.id, {
            status: 'error',
            processed: 0,
            success: 0,
            failed: 1,
            errorMessage: 'Return period not found in JSON and not provided.',
          });
        }
        return res.status(400).json({
          success: false,
          message: 'Return period not found in JSON and not provided.',
        });
      }

      if (!isReturnPeriodInFinancialYear(detectedReturnPeriod, financialYear)) {
        if (uploadRecord?.id) {
          await finalizeUpload(uploadRecord.id, {
            status: 'error',
            processed: 0,
            success: 0,
            failed: 1,
            errorMessage: `Return period ${detectedReturnPeriod} is outside financial year ${financialYear.name}.`,
            returnPeriod: detectedReturnPeriod,
          });
        }
        return res.status(400).json({
          success: false,
          message: `Return period ${detectedReturnPeriod} is outside financial year ${financialYear.name}.`,
        });
      }
    } else {
      // Excel/CSV processing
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
      
      const parsed = parseExcelGSTR2B(filePath);
      records = parsed.records;
      generatedDate = parsed.generatedDate || null;
    }

    if (hasRequestedGstinScope(req, requestedGstinId) && !resolvedGstinId) {
      if (uploadRecord?.id) {
        await finalizeUpload(uploadRecord.id, {
          status: 'error',
          processed: 0,
          success: 0,
          failed: 1,
          errorMessage: 'Selected GSTIN does not belong to selected client.',
          returnPeriod: detectedReturnPeriod || null,
        });
      }
      return res.status(400).json({
        success: false,
        message: 'Selected GSTIN does not belong to selected client.',
      });
    }

    // Insert records transactionally with dedupe fingerprint guard.
    await withDbTransaction(pool, async (db) => {
      for (const record of records) {
        try {
          const fingerprint = buildGstr2bFingerprint(record);
          const insertResult = await db.query(
            `INSERT INTO gstr2b_data (
              client_id, financial_year_id, return_period, generated_date, document_type, is_rejected,
              supplier_gstin, supplier_name, trade_name, supplier_filing_period, supplier_filing_date,
              invoice_number, invoice_date, invoice_value, place_of_supply, reverse_charge,
              taxable_value, igst, cgst, sgst, cess, itc_availability, reason,
              irn, irn_date, source_type, ims_status, note_type, note_number, note_date,
              original_invoice_number, original_invoice_date, port_code, boe_number, boe_date,
              isd_doc_number, isd_doc_date, isd_doc_type, raw_data, gstin_id, fingerprint
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29, $30, $31, $32, $33, $34, $35, $36, $37, $38, $39, $40, $41)
            ON CONFLICT (client_id, financial_year_id, return_period, fingerprint)
            WHERE fingerprint IS NOT NULL
            DO NOTHING`,
            [
              clientId, financialYearId, detectedReturnPeriod, generatedDate, record.document_type, record.is_rejected || false,
              record.supplier_gstin || null, record.supplier_name || null, record.trade_name || null,
              record.supplier_filing_period || null, record.supplier_filing_date || null,
              record.invoice_number || null, record.invoice_date || null, record.invoice_value || 0,
              record.place_of_supply || null, record.reverse_charge || 'N',
              record.taxable_value || 0, record.igst || 0, record.cgst || 0, record.sgst || 0, record.cess || 0,
              record.itc_availability || 'Y', record.reason || null,
              record.irn || null, record.irn_date || null, record.source_type || null, record.ims_status || null,
              record.note_type || null, record.note_number || null, record.note_date || null,
              record.original_invoice_number || null, record.original_invoice_date || null,
              record.port_code || null, record.boe_number || null, record.boe_date || null,
              record.isd_doc_number || null, record.isd_doc_date || null, record.isd_doc_type || null,
              JSON.stringify(record.raw_data || record),
              resolvedGstinId,
              fingerprint,
            ]
          );
          importedCount += insertResult.rowCount || 0;
        } catch (err) {
          errors.push({ invoice: record.invoice_number, error: err.message });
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
        returnPeriod: detectedReturnPeriod,
      });
    }

    res.json({
      success: true,
      message: `Imported ${importedCount} records from ${source}.`,
      data: {
        imported: importedCount,
        errors: errors.length,
        errorDetails: errors.slice(0, 10),
        returnPeriod: detectedReturnPeriod,
        source,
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
    console.error('Import GSTR-2B error:', error);
    res.status(500).json({ success: false, message: 'Server error during import: ' + error.message });
  } finally {
    safeUnlink(req.file?.path);
  }
});

// Delete single record
router.delete('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    await pool.query('DELETE FROM gstr2b_data WHERE id = $1', [id]);
    res.json({ success: true, message: 'Record deleted.' });
  } catch (error) {
    console.error('Delete GSTR-2B record error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Delete GSTR-2B data for a period
router.delete('/client/:clientId/period/:returnPeriod', async (req, res) => {
  try {
    const { clientId, returnPeriod } = req.params;
    const { financialYearId } = req.query;
    const gstinScope = await resolveGstinScope(pool, clientId, req, { fallbackToPrimary: false });

    let query = 'DELETE FROM gstr2b_data WHERE client_id = $1 AND return_period = $2';
    const params = [clientId, returnPeriod];

    if (financialYearId) {
      params.push(financialYearId);
      query += ` AND financial_year_id = $${params.length}`;
    }

    query = appendGstinIdScope(query, params, gstinScope);

    const result = await pool.query(query, params);
    res.json({ success: true, message: `Deleted ${result.rowCount} GSTR-2B records.` });
  } catch (error) {
    console.error('Delete GSTR-2B error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Delete GSTR-2B data for a date range.
router.delete('/client/:clientId/range', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId, start_date, end_date } = req.query;
    const gstinScope = await resolveGstinScope(pool, clientId, req, { fallbackToPrimary: false });

    if (!financialYearId || !start_date || !end_date) {
      return res.status(400).json({
        success: false,
        message: 'financialYearId, start_date and end_date are required.',
      });
    }

    let query = `DELETE FROM gstr2b_data
       WHERE client_id = $1
         AND financial_year_id = $2
         AND COALESCE(invoice_date, to_date(return_period, 'MMYYYY')) >= $3::date
         AND COALESCE(invoice_date, to_date(return_period, 'MMYYYY')) <= $4::date`;
    const params = [clientId, financialYearId, start_date, end_date];
    query = appendGstinIdScope(query, params, gstinScope);

    const result = await pool.query(query, params);

    res.json({ success: true, message: `Deleted ${result.rowCount} GSTR-2B records.` });
  } catch (error) {
    console.error('Delete GSTR-2B range error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Get document type summary
router.get('/client/:clientId/document-summary', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { returnPeriod, financialYearId, start_date, end_date } = req.query;
    const periodDateExpr = `COALESCE(invoice_date, to_date(return_period, 'MMYYYY'))`;
    const gstinScope = await resolveGstinScope(pool, clientId, req, { fallbackToPrimary: false });

    let query = `
      SELECT 
        document_type,
        is_rejected,
        COUNT(*) as count,
        SUM(taxable_value) as total_taxable,
        SUM(igst) as total_igst,
        SUM(cgst) as total_cgst,
        SUM(sgst) as total_sgst,
        SUM(cess) as total_cess
      FROM gstr2b_data 
      WHERE client_id = $1
    `;
    const params = [clientId];

    if (returnPeriod) {
      params.push(returnPeriod);
      query += ` AND return_period = $${params.length}`;
    }

    if (start_date) {
      params.push(start_date);
      query += ` AND ${periodDateExpr} >= $${params.length}::date`;
    }

    if (end_date) {
      params.push(end_date);
      query += ` AND ${periodDateExpr} <= $${params.length}::date`;
    }

    if (financialYearId) {
      params.push(financialYearId);
      query += ` AND financial_year_id = $${params.length}`;
    }

    query = appendGstinIdScope(query, params, gstinScope);

    query += ` GROUP BY document_type, is_rejected ORDER BY document_type, is_rejected`;

    const data = await pool.query(query, params);

    res.json({
      success: true,
      data: { summary: data.rows },
    });
  } catch (error) {
    console.error('Get document summary error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Get supplier-wise summary
router.get('/client/:clientId/supplier-summary', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { returnPeriod, financialYearId, start_date, end_date } = req.query;
    const periodDateExpr = `COALESCE(invoice_date, to_date(return_period, 'MMYYYY'))`;
    const gstinScope = await resolveGstinScope(pool, clientId, req, { fallbackToPrimary: false });

    let query = `
      SELECT 
        supplier_gstin,
        supplier_name,
        COUNT(*) as invoice_count,
        SUM(taxable_value) as total_taxable,
        SUM(igst + cgst + sgst) as total_tax,
        SUM(CASE WHEN NOT is_rejected THEN igst + cgst + sgst ELSE 0 END) as eligible_itc,
        SUM(CASE WHEN is_rejected THEN igst + cgst + sgst ELSE 0 END) as ineligible_itc
      FROM gstr2b_data 
      WHERE client_id = $1
    `;
    const params = [clientId];

    if (returnPeriod) {
      params.push(returnPeriod);
      query += ` AND return_period = $${params.length}`;
    }

    if (start_date) {
      params.push(start_date);
      query += ` AND ${periodDateExpr} >= $${params.length}::date`;
    }

    if (end_date) {
      params.push(end_date);
      query += ` AND ${periodDateExpr} <= $${params.length}::date`;
    }

    if (financialYearId) {
      params.push(financialYearId);
      query += ` AND financial_year_id = $${params.length}`;
    }

    query = appendGstinIdScope(query, params, gstinScope);

    query += ` GROUP BY supplier_gstin, supplier_name ORDER BY total_taxable DESC`;

    const data = await pool.query(query, params);

    res.json({
      success: true,
      data: { suppliers: data.rows },
    });
  } catch (error) {
    console.error('Get suppliers error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

module.exports = router;
module.exports._internals = {
  parseGSTR2BJson,
  parseExcelGSTR2B,
  buildGstr2bFingerprint,
  resolveGstinId: (clientId, gstin, requestedGstinId, req = null, options = {}) =>
    resolveGstinId(pool, clientId, gstin, requestedGstinId, req, options),
};

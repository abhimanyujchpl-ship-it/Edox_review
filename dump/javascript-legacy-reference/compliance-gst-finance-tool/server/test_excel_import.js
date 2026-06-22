// Test script for Excel GSTR-2B import
const xlsx = require('xlsx');
const path = require('path');
const fs = require('fs');

const filePath = path.join(__dirname, 'uploads', 'sample_gstr2b.xlsx');

if (!fs.existsSync(filePath)) {
  console.error('Sample Excel file not found at:', filePath);
  process.exit(1);
}

const parseDate = (dateStr) => {
  if (!dateStr) return null;
  
  if (typeof dateStr === 'string' && dateStr.includes('-')) {
    const parts = dateStr.split('-');
    if (parts.length === 3) {
      const [day, month, year] = parts;
      return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
    }
  }
  
  if (typeof dateStr === 'string' && dateStr.includes('/')) {
    const parts = dateStr.split('/');
    if (parts.length === 3) {
      const [day, month, year] = parts;
      return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
    }
  }
  
  if (typeof dateStr === 'number') {
    const date = new Date((dateStr - 25569) * 86400 * 1000);
    return date.toISOString().split('T')[0];
  }
  
  return null;
};

// Sheet configurations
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

const workbook = xlsx.readFile(filePath);

console.log('===== GSTR-2B Excel Test =====\n');
console.log(`Sheets in workbook: ${workbook.SheetNames.length}`);
console.log('');

const records = [];

for (const sheetName of workbook.SheetNames) {
  const config = sheetConfigs[sheetName];
  if (!config) {
    console.log(`Skipping sheet: ${sheetName} (not in config)`);
    continue;
  }
  
  const sheet = workbook.Sheets[sheetName];
  const rawData = xlsx.utils.sheet_to_json(sheet, { header: 1, defval: '' });
  
  let sheetRecordCount = 0;
  
  for (let i = config.startRow; i < rawData.length; i++) {
    const row = rawData[i];
    if (!row || row.length === 0 || !row[0]) continue;
    
    let record = {
      document_type: config.docType,
      is_rejected: config.rejected,
    };
    
    if (config.type === 'b2b') {
      record = {
        ...record,
        supplier_gstin: String(row[0] || ''),
        trade_name: String(row[1] || ''),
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
      record = {
        ...record,
        supplier_gstin: String(row[0] || ''),
        trade_name: String(row[1] || ''),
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
      record = {
        ...record,
        supplier_gstin: String(row[0] || ''),
        trade_name: String(row[1] || ''),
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
      record = {
        ...record,
        supplier_gstin: String(row[0] || ''),
        trade_name: String(row[1] || ''),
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
    
    if (record.supplier_gstin || record.invoice_number || record.boe_number) {
      records.push(record);
      sheetRecordCount++;
    }
  }
  
  if (sheetRecordCount > 0) {
    console.log(`Sheet "${sheetName}": ${sheetRecordCount} records`);
  }
}

console.log('');
console.log(`Total records parsed: ${records.length}`);
console.log('');

// Print document type summary
const docTypeSummary = {};
records.forEach(r => {
  const key = r.is_rejected ? `${r.document_type}(Rejected)` : r.document_type;
  docTypeSummary[key] = (docTypeSummary[key] || 0) + 1;
});

console.log('Document Type Summary:');
Object.entries(docTypeSummary).sort().forEach(([key, count]) => {
  console.log(`  ${key}: ${count}`);
});

// Print sample records
if (records.length > 0) {
  console.log('\nSample records (first 3):');
  records.slice(0, 3).forEach((r, i) => {
    console.log(`  ${i + 1}. ${r.document_type}${r.is_rejected ? '(Rej)' : ''}: ${r.supplier_gstin || r.port_code} - ${r.invoice_number} - ₹${r.taxable_value}`);
  });
}

// Full debug of Excel parsing
const xlsx = require('xlsx');
const path = require('path');

const filePath = path.join(__dirname, 'uploads', 'gstr2b_excel_test.xlsx');
const workbook = xlsx.readFile(filePath);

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

// Check if first cell looks like GSTIN (15 chars, starts with 2 digits)
const isValidGSTIN = (val) => {
  const str = String(val || '').trim();
  return str.length === 15 && /^\d{2}/.test(str);
};

const sheetConfigs = {
  'B2B': { docType: 'B2B', rejected: false, type: 'b2b' },
  'B2BA': { docType: 'B2BA', rejected: false, type: 'b2b' },
  'B2B-CDNR': { docType: 'CDNR', rejected: false, type: 'cdnr' },
  'B2B-CDNRA': { docType: 'CDNRA', rejected: false, type: 'cdnr' },
  'ECO': { docType: 'ECO', rejected: false, type: 'b2b' },
  'ECOA': { docType: 'ECOA', rejected: false, type: 'b2b' },
  'ISD': { docType: 'ISD', rejected: false, type: 'isd' },
  'ISDA': { docType: 'ISDA', rejected: false, type: 'isd' },
  'IMPG': { docType: 'IMPG', rejected: false, type: 'impg' },
  'IMPGA': { docType: 'IMPGA', rejected: false, type: 'impg' },
  'IMPGSEZ': { docType: 'IMPGSEZ', rejected: false, type: 'impgsez' },
  'IMPGSEZA': { docType: 'IMPGSEZA', rejected: false, type: 'impgsez' },
  'B2B (ITC Reversal)': { docType: 'B2B-ITCR', rejected: false, type: 'b2b' },
  'B2BA (ITC Reversal)': { docType: 'B2BA-ITCR', rejected: false, type: 'b2b' },
  'B2B-DNR': { docType: 'DNR', rejected: false, type: 'cdnr' },
  'B2B-DNRA': { docType: 'DNRA', rejected: false, type: 'cdnr' },
  'B2B(Rejected)': { docType: 'B2B', rejected: true, type: 'b2b' },
  'B2BA(Rejected)': { docType: 'B2BA', rejected: true, type: 'b2b' },
  'B2B-CDNR(Rejected)': { docType: 'CDNR', rejected: true, type: 'cdnr' },
  'B2B-CDNRA(Rejected)': { docType: 'CDNRA', rejected: true, type: 'cdnr' },
  'ECO(Rejected)': { docType: 'ECO', rejected: true, type: 'b2b' },
  'ECOA(Rejected)': { docType: 'ECOA', rejected: true, type: 'b2b' },
  'ISD(Rejected)': { docType: 'ISD', rejected: true, type: 'isd' },
  'ISDA(Rejected)': { docType: 'ISDA', rejected: true, type: 'isd' },
};

const records = [];

for (const sheetName of workbook.SheetNames) {
  const config = sheetConfigs[sheetName];
  if (!config) continue;
  
  const sheet = workbook.Sheets[sheetName];
  const rawData = xlsx.utils.sheet_to_json(sheet, { header: 1, defval: '' });
  
  // Find first row with GSTIN (auto-detect data start)
  let dataStartRow = -1;
  for (let i = 0; i < rawData.length; i++) {
    if (rawData[i] && isValidGSTIN(rawData[i][0])) {
      dataStartRow = i;
      break;
    }
    // For IMPG, check for port code pattern
    if (config.type === 'impg' && rawData[i] && String(rawData[i][0]).length === 6) {
      dataStartRow = i;
      break;
    }
  }
  
  if (dataStartRow === -1) {
    console.log(`Sheet "${sheetName}": No data found`);
    continue;
  }
  
  console.log(`Sheet "${sheetName}": Data starts at row ${dataStartRow}`);
  
  for (let i = dataStartRow; i < rawData.length; i++) {
    const row = rawData[i];
    if (!row || row.length === 0) continue;
    
    // Skip if first cell is empty or not valid
    const firstCell = String(row[0] || '').trim();
    if (!firstCell) continue;
    
    let record = {
      document_type: config.docType,
      is_rejected: config.rejected,
    };
    
    if (config.type === 'b2b') {
      // B2B: Col 0=GSTIN, 1=Name, 2=InvNo, 3=Type, 4=Date, 5=Value, 6=POS, 7=RC, 8=Taxable, 9=IGST, 10=CGST, 11=SGST, 12=CESS
      record = {
        ...record,
        supplier_gstin: firstCell,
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
    }
    
    if (record.supplier_gstin || record.invoice_number) {
      records.push(record);
    }
  }
}

console.log('\n===== Summary =====');
console.log(`Total records: ${records.length}`);

// Group by doc type
const byType = {};
records.forEach(r => {
  const key = r.is_rejected ? `${r.document_type}(Rejected)` : r.document_type;
  byType[key] = (byType[key] || 0) + 1;
});
console.log('By type:', byType);

// Print first 3 records
console.log('\nFirst 3 records:');
records.slice(0, 3).forEach((r, i) => {
  console.log(`${i+1}. ${r.supplier_gstin} | ${r.invoice_number} | ${r.invoice_date} | Taxable: ${r.taxable_value} | IGST: ${r.igst} | CGST: ${r.cgst} | SGST: ${r.sgst}`);
});

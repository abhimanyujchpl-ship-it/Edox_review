// Debug Excel structure for GSTR-2B
const xlsx = require('xlsx');
const path = require('path');

const filePath = path.join(__dirname, 'uploads', 'gstr2b_excel_test.xlsx');
const workbook = xlsx.readFile(filePath);

console.log('===== GSTR-2B Excel Debug =====\n');
console.log('Sheet Names:', workbook.SheetNames);
console.log('');

// Focus on B2B sheet
const b2bSheet = workbook.Sheets['B2B'];
const rawData = xlsx.utils.sheet_to_json(b2bSheet, { header: 1, defval: '' });

console.log('B2B Sheet - Total Rows:', rawData.length);
console.log('');

// Print first 10 rows to understand structure
console.log('First 10 rows of B2B sheet:');
for (let i = 0; i < Math.min(10, rawData.length); i++) {
  const row = rawData[i];
  console.log(`Row ${i}: [${row.slice(0, 5).map(c => String(c).substring(0, 20)).join(' | ')}]`);
}

console.log('');

// Check where actual data starts
console.log('Checking for GSTIN pattern (starts with 2 digits):');
for (let i = 0; i < Math.min(15, rawData.length); i++) {
  const row = rawData[i];
  const firstCell = String(row[0] || '');
  const isGSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z]{1}[A-Z\d]{1}[Z]{1}[A-Z\d]{1}$/.test(firstCell);
  console.log(`Row ${i}: "${firstCell.substring(0, 25)}" - ${isGSTIN ? 'GSTIN FOUND!' : 'Not GSTIN'}`);
}

console.log('');

// Print row 6 and 7 in detail
console.log('Row 6 (index 6) - Full content:');
if (rawData[6]) {
  rawData[6].forEach((cell, idx) => {
    if (cell) console.log(`  Col ${idx}: ${cell}`);
  });
}

console.log('');
console.log('Row 7 (index 7) - Full content:');
if (rawData[7]) {
  rawData[7].forEach((cell, idx) => {
    if (cell) console.log(`  Col ${idx}: ${cell}`);
  });
}

// Check B2B(Rejected) sheet
console.log('\n===== B2B(Rejected) Sheet =====');
const rejSheet = workbook.Sheets['B2B(Rejected)'];
if (rejSheet) {
  const rejData = xlsx.utils.sheet_to_json(rejSheet, { header: 1, defval: '' });
  console.log('Total Rows:', rejData.length);
  for (let i = 0; i < Math.min(10, rejData.length); i++) {
    const row = rejData[i];
    console.log(`Row ${i}: [${row.slice(0, 5).map(c => String(c).substring(0, 20)).join(' | ')}]`);
  }
} else {
  console.log('Sheet not found');
}

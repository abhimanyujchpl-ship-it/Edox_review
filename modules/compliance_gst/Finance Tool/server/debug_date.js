// Check date format in Excel
const xlsx = require('xlsx');
const path = require('path');

const filePath = path.join(__dirname, 'uploads', 'gstr2b_excel_test.xlsx');
const workbook = xlsx.readFile(filePath);

const sheet = workbook.Sheets['B2B'];
const rawData = xlsx.utils.sheet_to_json(sheet, { header: 1, defval: '' });

console.log('Checking date values in column 4:');
for (let i = 6; i < 10; i++) {
  const row = rawData[i];
  const dateVal = row[4];
  console.log(`Row ${i}, Col 4: value="${dateVal}", type=${typeof dateVal}`);
}

// Also test with raw:false to see formatted values
const rawData2 = xlsx.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: false });
console.log('\nWith raw:false (formatted):');
for (let i = 6; i < 10; i++) {
  const row = rawData2[i];
  const dateVal = row[4];
  console.log(`Row ${i}, Col 4: value="${dateVal}", type=${typeof dateVal}`);
}

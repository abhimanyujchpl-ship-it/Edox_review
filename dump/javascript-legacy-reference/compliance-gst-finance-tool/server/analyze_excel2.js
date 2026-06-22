const xlsx = require('xlsx');
const path = require('path');

const filePath = path.join(__dirname, 'uploads/sample_gstr2b.xlsx');
const workbook = xlsx.readFile(filePath);

console.log('=== Analyzing B2B Sheet ===\n');

const sheet = workbook.Sheets['B2B'];
const data = xlsx.utils.sheet_to_json(sheet, { header: 1 });

// Find the header row (usually has GSTIN column)
for (let i = 0; i < Math.min(data.length, 15); i++) {
  const row = data[i];
  if (row && row.length > 0) {
    console.log(`Row ${i + 1}:`, row.slice(0, 10));
  }
}

console.log('\n=== Analyzing B2B-CDNR Sheet ===\n');
const cdnrSheet = workbook.Sheets['B2B-CDNR'];
if (cdnrSheet) {
  const cdnrData = xlsx.utils.sheet_to_json(cdnrSheet, { header: 1 });
  for (let i = 0; i < Math.min(cdnrData.length, 10); i++) {
    const row = cdnrData[i];
    if (row && row.length > 0) {
      console.log(`Row ${i + 1}:`, row.slice(0, 10));
    }
  }
}

console.log('\n=== Analyzing IMPG Sheet ===\n');
const impgSheet = workbook.Sheets['IMPG'];
if (impgSheet) {
  const impgData = xlsx.utils.sheet_to_json(impgSheet, { header: 1 });
  for (let i = 0; i < Math.min(impgData.length, 10); i++) {
    const row = impgData[i];
    if (row && row.length > 0) {
      console.log(`Row ${i + 1}:`, row.slice(0, 10));
    }
  }
}

console.log('\n=== Analyzing ISD Sheet ===\n');
const isdSheet = workbook.Sheets['ISD'];
if (isdSheet) {
  const isdData = xlsx.utils.sheet_to_json(isdSheet, { header: 1 });
  for (let i = 0; i < Math.min(isdData.length, 10); i++) {
    const row = isdData[i];
    if (row && row.length > 0) {
      console.log(`Row ${i + 1}:`, row.slice(0, 10));
    }
  }
}

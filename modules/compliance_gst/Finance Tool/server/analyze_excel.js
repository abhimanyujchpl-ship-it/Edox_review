const xlsx = require('xlsx');
const path = require('path');

const filePath = path.join(__dirname, 'uploads/sample_gstr2b.xlsx');
const workbook = xlsx.readFile(filePath);

console.log('=== GSTR-2B Excel Structure ===\n');
console.log('Sheet Names:', workbook.SheetNames);
console.log('\n');

workbook.SheetNames.forEach(sheetName => {
  const sheet = workbook.Sheets[sheetName];
  const data = xlsx.utils.sheet_to_json(sheet, { header: 1 });
  
  console.log(`\n=== Sheet: ${sheetName} ===`);
  console.log(`Rows: ${data.length}`);
  
  if (data.length > 0) {
    console.log('Headers (Row 1):');
    console.log(data[0]);
    
    if (data.length > 1 && data[1]) {
      console.log('\nSample Data (Row 2):');
      console.log(data[1]);
    }
  }
});

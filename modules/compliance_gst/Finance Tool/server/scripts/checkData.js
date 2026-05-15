const pool = require('../config/database');

async function main() {
  // Check gstr1_data: party_gstin vs receiver_gstin, rate vs tax_rate
  let r = await pool.query(`SELECT id, receiver_gstin, party_gstin, rate, tax_rate FROM gstr1_data LIMIT 5`);
  console.log('=== gstr1_data (receiver_gstin vs party_gstin, rate vs tax_rate) ===');
  r.rows.forEach(row => console.log(JSON.stringify(row)));

  // Check books_sales: customer_gstin, rate vs tax_rate
  r = await pool.query(`SELECT id, customer_gstin, rate, tax_rate FROM books_sales LIMIT 5`);
  console.log('\n=== books_sales (customer_gstin, rate vs tax_rate) ===');
  r.rows.forEach(row => console.log(JSON.stringify(row)));

  // Check books_purchases: supplier_gstin, rate vs tax_rate
  r = await pool.query(`SELECT id, supplier_gstin, rate, tax_rate FROM books_purchases LIMIT 5`);
  console.log('\n=== books_purchases (supplier_gstin, rate vs tax_rate) ===');
  r.rows.forEach(row => console.log(JSON.stringify(row)));

  // Check gstr2b_data columns
  r = await pool.query(`SELECT id, supplier_gstin, supplier_name FROM gstr2b_data LIMIT 5`);
  console.log('\n=== gstr2b_data (supplier_gstin) ===');
  r.rows.forEach(row => console.log(JSON.stringify(row)));

  process.exit();
}

main().catch(e => { console.error(e); process.exit(1); });

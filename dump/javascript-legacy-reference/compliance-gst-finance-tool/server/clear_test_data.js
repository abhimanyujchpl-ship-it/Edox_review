// Clear test data
const { Pool } = require('pg');
const pool = new Pool({ user: 'postgres', host: 'localhost', database: 'gst_reconciliation', password: 'Sai2.0', port: 55432 });

async function clearData() {
  const result = await pool.query("DELETE FROM gstr2b_data WHERE return_period = '042025'");
  console.log('Deleted ' + result.rowCount + ' records');
  process.exit();
}
clearData();

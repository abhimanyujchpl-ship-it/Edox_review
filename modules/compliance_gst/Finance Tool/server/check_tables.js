const { Pool } = require('pg');
const pool = new Pool({ 
  user: 'postgres', 
  host: 'localhost', 
  database: 'gst_reconciliation', 
  password: 'Sai2.0', 
  port: 5432 
});

async function check() {
  try {
    const tables = await pool.query(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name`);
    console.log('Tables:', tables.rows.map(x => x.table_name).join(', '));
    
    // Check if uploads table exists and its columns
    const uploadsCheck = await pool.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'uploads' ORDER BY ordinal_position`);
    console.log('Uploads columns:', uploadsCheck.rows.map(x => x.column_name).join(', '));
    
    // Check if books_purchases exists and its columns
    const purchasesCheck = await pool.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'books_purchases' ORDER BY ordinal_position`);
    console.log('books_purchases columns:', purchasesCheck.rows.map(x => x.column_name).join(', '));
    
  } catch (e) {
    console.error(e);
  } finally {
    pool.end();
  }
}
check();

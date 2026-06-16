const { Pool } = require('pg');

const pool = new Pool({
  user: 'postgres',
  host: 'localhost',
  database: 'gst_reconciliation',
  password: 'Sai2.0',
  port: 55432,
});

async function checkSchema() {
  try {
    const result = await pool.query(`
      SELECT column_name, data_type, character_maximum_length 
      FROM information_schema.columns 
      WHERE table_name = 'gstr2b_data' 
      ORDER BY ordinal_position
    `);
    
    console.log('gstr2b_data columns:');
    result.rows.forEach(c => {
      const type = c.character_maximum_length 
        ? `${c.data_type}(${c.character_maximum_length})` 
        : c.data_type;
      console.log(`  ${c.column_name}: ${type}`);
    });

    process.exit(0);
  } catch (e) {
    console.error('Error:', e.message);
    process.exit(1);
  }
}
checkSchema();

const pool = require('../config/database');

async function main() {
  const tables = ['gstr1_data', 'gstr2b_data', 'gstr3b_data', 'books_sales', 'books_purchases'];
  for (const table of tables) {
    const result = await pool.query(
      `SELECT column_name FROM information_schema.columns WHERE table_name = $1 ORDER BY ordinal_position`,
      [table]
    );
    console.log(`\n=== ${table} ===`);
    console.log(result.rows.map(r => r.column_name).join(', '));
  }
  process.exit();
}

main().catch(e => { console.error(e); process.exit(1); });

const pool = require('./config/database');
(async () => {
  const result = await pool.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'gstr3b_data' ORDER BY ordinal_position`);
  console.log('Columns:', result.rows.map(r => r.column_name).join(', '));
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });

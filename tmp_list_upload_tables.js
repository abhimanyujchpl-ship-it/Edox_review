const pool = require('./modules/compliance_gst/Finance Tool/server/config/database');
(async () => {
  const tables = await pool.query(`
    SELECT table_name
    FROM information_schema.tables
    WHERE table_schema='public'
      AND table_name LIKE '%upload%'
    ORDER BY table_name
  `);
  console.log('upload-like tables:', tables.rows.map(r=>r.table_name).join(', '));
  for (const t of tables.rows) {
    const cols = await pool.query(`
      SELECT column_name, data_type
      FROM information_schema.columns
      WHERE table_schema='public' AND table_name=$1
      ORDER BY ordinal_position
    `,[t.table_name]);
    console.log('TABLE', t.table_name);
    cols.rows.forEach((c)=>console.log(' ', c.column_name, c.data_type));
    const sample = await pool.query(`SELECT * FROM ${t.table_name} ORDER BY 1 DESC LIMIT 5`);
    console.log(' sample rows:', sample.rowCount);
    sample.rows.forEach((r)=>console.log(' ', r));
  }
  await pool.end();
})();

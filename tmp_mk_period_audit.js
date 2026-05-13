const pool = require('./modules/compliance_gst/Finance Tool/server/config/database');
(async () => {
  const clientId = 7;
  const fy = 16;
  const tables = [
    ['gstr1_data','return_period','created_at'],
    ['gstr2b_data','return_period','created_at'],
    ['gstr3b_data','return_period','updated_at'],
    ['e_invoice_data','return_period','created_at'],
    ['books_sales','return_period','created_at'],
    ['books_purchases','return_period','created_at'],
  ];
  for (const [table, periodCol, tsCol] of tables) {
    const q = await pool.query(`
      SELECT ${periodCol} as period, COUNT(*)::int as count,
             MIN(${tsCol}) as min_ts, MAX(${tsCol}) as max_ts
      FROM ${table}
      WHERE client_id=$1 AND financial_year_id=$2
      GROUP BY ${periodCol}
      ORDER BY ${periodCol}
    `,[clientId, fy]);
    console.log('TABLE', table, 'rows', q.rowCount);
    for (const row of q.rows) {
      console.log(' ', row.period, 'count=', row.count, 'min=', row.min_ts, 'max=', row.max_ts);
    }
  }
  const uploads = await pool.query(`
    SELECT id, upload_type, return_period, status, source_name, created_at, total_records, successful_records
    FROM import_uploads
    WHERE client_id=$1 AND financial_year_id=$2
    ORDER BY created_at DESC
    LIMIT 50
  `,[clientId, fy]);
  console.log('UPLOADS', uploads.rowCount);
  uploads.rows.forEach((row) => {
    console.log(' ', row.id, row.upload_type, row.return_period, row.status, row.source_name, row.created_at, row.total_records, row.successful_records);
  });
  await pool.end();
})();

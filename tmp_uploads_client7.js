const pool = require('./modules/compliance_gst/Finance Tool/server/config/database');
(async () => {
  const q = await pool.query(`
    SELECT id, upload_type, return_period, status, original_filename, created_at, records_processed, records_success
    FROM uploads
    WHERE client_id=$1 AND financial_year_id=$2
    ORDER BY created_at ASC
  `,[7,16]);
  console.log('uploads rows', q.rowCount);
  q.rows.forEach(r=>console.log(r.id, r.upload_type, r.return_period, r.status, r.original_filename, r.created_at, r.records_processed, r.records_success));
  await pool.end();
})();

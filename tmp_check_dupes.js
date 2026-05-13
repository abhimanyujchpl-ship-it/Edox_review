const pool = require('./modules/compliance_gst/Finance Tool/server/config/database');
(async () => {
  const clientId = 7;
  const fy = 16;
  const period = '042025';
  const q1 = await pool.query(`
    SELECT invoice_number, receiver_gstin, COUNT(*) as c
    FROM gstr1_data
    WHERE client_id=$1 AND financial_year_id=$2 AND return_period=$3
    GROUP BY invoice_number, receiver_gstin
    HAVING COUNT(*) > 1
    ORDER BY COUNT(*) DESC, invoice_number
    LIMIT 20
  `,[clientId, fy, period]);
  const q2 = await pool.query(`
    SELECT invoice_number, customer_gstin, COUNT(*) as c
    FROM books_sales
    WHERE client_id=$1 AND financial_year_id=$2 AND return_period=$3
    GROUP BY invoice_number, customer_gstin
    HAVING COUNT(*) > 1
    ORDER BY COUNT(*) DESC, invoice_number
    LIMIT 20
  `,[clientId, fy, period]);
  console.log('gstr1 duplicates', q1.rowCount);
  console.log(q1.rows);
  console.log('books duplicates', q2.rowCount);
  console.log(q2.rows);
  await pool.end();
})();

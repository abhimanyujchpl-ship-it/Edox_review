const pool = require('../config/database');

async function backfill() {
  try {
    const salesBookDate = await pool.query(`
      UPDATE books_sales
      SET book_date = COALESCE(book_date, invoice_date)
      WHERE book_date IS NULL AND invoice_date IS NOT NULL
    `);

    const salesReturnPeriod = await pool.query(`
      UPDATE books_sales
      SET return_period = to_char(book_date, 'MMYYYY')
      WHERE book_date IS NOT NULL
        AND return_period IS DISTINCT FROM to_char(book_date, 'MMYYYY')
    `);

    const purchasesBookDate = await pool.query(`
      UPDATE books_purchases
      SET book_voucher_date = COALESCE(book_voucher_date, invoice_date)
      WHERE book_voucher_date IS NULL AND invoice_date IS NOT NULL
    `);

    const purchasesReturnPeriod = await pool.query(`
      UPDATE books_purchases
      SET return_period = to_char(book_voucher_date, 'MMYYYY')
      WHERE book_voucher_date IS NOT NULL
        AND return_period IS DISTINCT FROM to_char(book_voucher_date, 'MMYYYY')
    `);

    console.log('Backfill complete.');
    console.log(`books_sales: book_date filled ${salesBookDate.rowCount}, return_period updated ${salesReturnPeriod.rowCount}`);
    console.log(
      `books_purchases: book_voucher_date filled ${purchasesBookDate.rowCount}, return_period updated ${purchasesReturnPeriod.rowCount}`
    );
  } catch (error) {
    console.error('Backfill failed:', error);
  } finally {
    await pool.end();
  }
}

backfill();

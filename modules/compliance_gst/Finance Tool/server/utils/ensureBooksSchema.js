const pool = require('../config/database');

const ensureBooksSchema = async () => {
  try {
    await pool.query(`
      ALTER TABLE books_purchases
      ADD COLUMN IF NOT EXISTS ledger_name VARCHAR(255),
      ADD COLUMN IF NOT EXISTS expense_category VARCHAR(255);
    `);
  } catch (error) {
    console.error('Ensure books schema error:', error);
  }
};

module.exports = { ensureBooksSchema };

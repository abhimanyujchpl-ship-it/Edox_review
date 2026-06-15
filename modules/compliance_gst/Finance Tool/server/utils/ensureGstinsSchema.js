const pool = require('../config/database');

const ensureGstinsSchema = async () => {
  try {
    await pool.query(`
      ALTER TABLE client_gstins
        ADD COLUMN IF NOT EXISTS gstn_username VARCHAR(150),
        ADD COLUMN IF NOT EXISTS e_invoice_applicable BOOLEAN DEFAULT true;
    `);
  } catch (error) {
    console.error('Ensure GSTIN schema error:', error);
  }
};

module.exports = { ensureGstinsSchema };

const pool = require('../config/database');

/**
 * Ensure ledgers schema exists for storing Credit, Cash, and Liability Ledgers
 */
async function ensureLedgersSchema() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Credit Ledger Table
    await client.query(`
      CREATE TABLE IF NOT EXISTS credit_ledger (
        id SERIAL PRIMARY KEY,
        client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
        financial_year_id INTEGER NOT NULL REFERENCES financial_years(id) ON DELETE CASCADE,
        upload_id INTEGER REFERENCES uploads(id) ON DELETE SET NULL,
        gstin VARCHAR(15),
        sr_no INTEGER,
        date DATE,
        reference_no VARCHAR(255),
        tax_period VARCHAR(20),
        description TEXT,
        transaction_type VARCHAR(10) CHECK (transaction_type IN ('Debit', 'Credit')),
        -- Credit/Debit amounts
        credit_igst DECIMAL(15, 2) DEFAULT 0,
        credit_cgst DECIMAL(15, 2) DEFAULT 0,
        credit_sgst DECIMAL(15, 2) DEFAULT 0,
        credit_cess DECIMAL(15, 2) DEFAULT 0,
        credit_total DECIMAL(15, 2) DEFAULT 0,
        -- Balance Available        
        balance_igst DECIMAL(15, 2) DEFAULT 0,
        balance_cgst DECIMAL(15, 2) DEFAULT 0,
        balance_sgst DECIMAL(15, 2) DEFAULT 0,
        balance_cess DECIMAL(15, 2) DEFAULT 0,
        balance_total DECIMAL(15, 2) DEFAULT 0,
        is_frozen BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_credit_ledger_client_fy 
      ON credit_ledger(client_id, financial_year_id)
    `);
    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_credit_ledger_client_fy_date_sr
      ON credit_ledger(client_id, financial_year_id, date, sr_no)
    `);

    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_credit_ledger_date 
      ON credit_ledger(date)
    `);

    // Cash Ledger Table
    await client.query(`
      CREATE TABLE IF NOT EXISTS cash_ledger (
        id SERIAL PRIMARY KEY,
        client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
        financial_year_id INTEGER NOT NULL REFERENCES financial_years(id) ON DELETE CASCADE,
        upload_id INTEGER REFERENCES uploads(id) ON DELETE SET NULL,
        gstin VARCHAR(15),
        sr_no INTEGER,
        date_of_deposit DATE,
        time_of_deposit TIME,
        reporting_date DATE,
        reference_no VARCHAR(255),
        tax_period VARCHAR(20),
        description TEXT,
        transaction_type VARCHAR(10) CHECK (transaction_type IN ('Debit', 'Credit')),
        -- IGST Amounts
        igst_tax_debit DECIMAL(15, 2) DEFAULT 0,
        igst_interest_debit DECIMAL(15, 2) DEFAULT 0,
        igst_penalty_debit DECIMAL(15, 2) DEFAULT 0,
        igst_fee_debit DECIMAL(15, 2) DEFAULT 0,
        igst_others_debit DECIMAL(15, 2) DEFAULT 0,
        igst_total_debit DECIMAL(15, 2) DEFAULT 0,
        -- CGST Amounts
        cgst_tax_debit DECIMAL(15, 2) DEFAULT 0,
        cgst_interest_debit DECIMAL(15, 2) DEFAULT 0,
        cgst_penalty_debit DECIMAL(15, 2) DEFAULT 0,
        cgst_fee_debit DECIMAL(15, 2) DEFAULT 0,
        cgst_others_debit DECIMAL(15, 2) DEFAULT 0,
        cgst_total_debit DECIMAL(15, 2) DEFAULT 0,
        -- SGST Amounts
        sgst_tax_debit DECIMAL(15, 2) DEFAULT 0,
        sgst_interest_debit DECIMAL(15, 2) DEFAULT 0,
        sgst_penalty_debit DECIMAL(15, 2) DEFAULT 0,
        sgst_fee_debit DECIMAL(15, 2) DEFAULT 0,
        sgst_others_debit DECIMAL(15, 2) DEFAULT 0,
        sgst_total_debit DECIMAL(15, 2) DEFAULT 0,
        -- CESS Amounts
        cess_tax_debit DECIMAL(15, 2) DEFAULT 0,
        cess_interest_debit DECIMAL(15, 2) DEFAULT 0,
        cess_penalty_debit DECIMAL(15, 2) DEFAULT 0,
        cess_fee_debit DECIMAL(15, 2) DEFAULT 0,
        cess_others_debit DECIMAL(15, 2) DEFAULT 0,
        cess_total_debit DECIMAL(15, 2) DEFAULT 0,
        -- IGST Balance
        igst_tax_balance DECIMAL(15, 2) DEFAULT 0,
        igst_interest_balance DECIMAL(15, 2) DEFAULT 0,
        igst_penalty_balance DECIMAL(15, 2) DEFAULT 0,
        igst_fee_balance DECIMAL(15, 2) DEFAULT 0,
        igst_others_balance DECIMAL(15, 2) DEFAULT 0,
        igst_total_balance DECIMAL(15, 2) DEFAULT 0,
        -- CGST Balance
        cgst_tax_balance DECIMAL(15, 2) DEFAULT 0,
        cgst_interest_balance DECIMAL(15, 2) DEFAULT 0,
        cgst_penalty_balance DECIMAL(15, 2) DEFAULT 0,
        cgst_fee_balance DECIMAL(15, 2) DEFAULT 0,
        cgst_others_balance DECIMAL(15, 2) DEFAULT 0,
        cgst_total_balance DECIMAL(15, 2) DEFAULT 0,
        -- SGST Balance
        sgst_tax_balance DECIMAL(15, 2) DEFAULT 0,
        sgst_interest_balance DECIMAL(15, 2) DEFAULT 0,
        sgst_penalty_balance DECIMAL(15, 2) DEFAULT 0,
        sgst_fee_balance DECIMAL(15, 2) DEFAULT 0,
        sgst_others_balance DECIMAL(15, 2) DEFAULT 0,
        sgst_total_balance DECIMAL(15, 2) DEFAULT 0,
        -- CESS Balance
        cess_tax_balance DECIMAL(15, 2) DEFAULT 0,
        cess_interest_balance DECIMAL(15, 2) DEFAULT 0,
        cess_penalty_balance DECIMAL(15, 2) DEFAULT 0,
        cess_fee_balance DECIMAL(15, 2) DEFAULT 0,
        cess_others_balance DECIMAL(15, 2) DEFAULT 0,
        cess_total_balance DECIMAL(15, 2) DEFAULT 0,
        is_frozen BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_cash_ledger_client_fy 
      ON cash_ledger(client_id, financial_year_id)
    `);
    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_cash_ledger_client_fy_date_sr
      ON cash_ledger(client_id, financial_year_id, date_of_deposit, sr_no)
    `);

    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_cash_ledger_date 
      ON cash_ledger(date_of_deposit)
    `);

    // Liability Ledger Table (Tax Liability and ITC Comparison)
    await client.query(`
      CREATE TABLE IF NOT EXISTS liability_ledger (
        id SERIAL PRIMARY KEY,
        client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
        financial_year_id INTEGER NOT NULL REFERENCES financial_years(id) ON DELETE CASCADE,
        upload_id INTEGER REFERENCES uploads(id) ON DELETE SET NULL,
        gstin VARCHAR(15),
        tax_period VARCHAR(20),
        -- GSTR-3B Liability
        gstr3b_igst DECIMAL(15, 2) DEFAULT 0,
        gstr3b_cgst DECIMAL(15, 2) DEFAULT 0,
        gstr3b_sgst DECIMAL(15, 2) DEFAULT 0,
        gstr3b_cess DECIMAL(15, 2) DEFAULT 0,
        -- GSTR-2B/1 Amounts
        gstr2b_igst DECIMAL(15, 2) DEFAULT 0,
        gstr2b_cgst DECIMAL(15, 2) DEFAULT 0,
        gstr2b_sgst DECIMAL(15, 2) DEFAULT 0,
        gstr2b_cess DECIMAL(15, 2) DEFAULT 0,
        -- Shortfall/Excess (GSTR-3B - GSTR-2B)
        diff_igst DECIMAL(15, 2) DEFAULT 0,
        diff_cgst DECIMAL(15, 2) DEFAULT 0,
        diff_sgst DECIMAL(15, 2) DEFAULT 0,
        diff_cess DECIMAL(15, 2) DEFAULT 0,
        -- Cumulative Shortfall/Excess
        cumulative_igst DECIMAL(15, 2) DEFAULT 0,
        cumulative_cgst DECIMAL(15, 2) DEFAULT 0,
        cumulative_sgst DECIMAL(15, 2) DEFAULT 0,
        cumulative_cess DECIMAL(15, 2) DEFAULT 0,
        -- Percentage
        percent_igst DECIMAL(10, 2) DEFAULT 0,
        percent_cgst DECIMAL(10, 2) DEFAULT 0,
        percent_sgst DECIMAL(10, 2) DEFAULT 0,
        percent_cess DECIMAL(10, 2) DEFAULT 0,
        is_frozen BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(client_id, financial_year_id, tax_period)
      )
    `);

    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_liability_ledger_client_fy 
      ON liability_ledger(client_id, financial_year_id)
    `);
    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_liability_ledger_client_fy_period
      ON liability_ledger(client_id, financial_year_id, tax_period)
    `);

    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_liability_ledger_period 
      ON liability_ledger(tax_period)
    `);

    await client.query('COMMIT');
    console.log('✓ Ledgers schema ensured');
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Error ensuring ledgers schema:', error);
    throw error;
  } finally {
    client.release();
  }
}

module.exports = { ensureLedgersSchema };

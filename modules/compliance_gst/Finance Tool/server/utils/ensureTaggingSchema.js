const pool = require('../config/database');

const ensureTaggingSchema = async () => {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS compliance_settings (
        id SERIAL PRIMARY KEY,
        client_id INTEGER NOT NULL UNIQUE REFERENCES clients(id) ON DELETE CASCADE,
        settings JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS gstr1_books_tags (
        id SERIAL PRIMARY KEY,
        client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
        financial_year_id INTEGER NOT NULL REFERENCES financial_years(id) ON DELETE CASCADE,
        gstr1_id INTEGER NOT NULL,
        books_sales_id INTEGER NOT NULL,
        match_type VARCHAR(20) NOT NULL,
        match_score DECIMAL(5,2),
        match_fields JSONB,
        is_confirmed BOOLEAN DEFAULT false,
        tagged_by INTEGER REFERENCES users(id),
        tagged_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        untagged_at TIMESTAMP,
        untagged_by INTEGER REFERENCES users(id),
        notes TEXT,
        gstr1_fingerprint VARCHAR(255),
        books_fingerprint VARCHAR(255),
        UNIQUE(gstr1_id, books_sales_id)
      );
      CREATE INDEX IF NOT EXISTS idx_gstr1_books_client_fy ON gstr1_books_tags(client_id, financial_year_id);
      CREATE INDEX IF NOT EXISTS idx_gstr1_books_gstr1 ON gstr1_books_tags(gstr1_id);
      CREATE INDEX IF NOT EXISTS idx_gstr1_books_sales ON gstr1_books_tags(books_sales_id);
    `);
    await pool.query(`
      ALTER TABLE gstr1_books_tags
        ADD COLUMN IF NOT EXISTS gstr1_fingerprint VARCHAR(255),
        ADD COLUMN IF NOT EXISTS books_fingerprint VARCHAR(255);
      CREATE INDEX IF NOT EXISTS idx_gstr1_books_gstr1_fp ON gstr1_books_tags(client_id, gstr1_fingerprint);
      CREATE INDEX IF NOT EXISTS idx_gstr1_books_books_fp ON gstr1_books_tags(client_id, books_fingerprint);
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS gstr2b_purchases_tags (
        id SERIAL PRIMARY KEY,
        client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
        financial_year_id INTEGER NOT NULL REFERENCES financial_years(id) ON DELETE CASCADE,
        gstr2b_id INTEGER NOT NULL,
        books_purchases_id INTEGER NOT NULL,
        match_type VARCHAR(20) NOT NULL,
        match_score DECIMAL(5,2),
        match_fields JSONB,
        is_confirmed BOOLEAN DEFAULT false,
        tagged_by INTEGER REFERENCES users(id),
        tagged_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        untagged_at TIMESTAMP,
        untagged_by INTEGER REFERENCES users(id),
        notes TEXT,
        gstr2b_fingerprint VARCHAR(255),
        books_fingerprint VARCHAR(255),
        UNIQUE(gstr2b_id, books_purchases_id)
      );
      CREATE INDEX IF NOT EXISTS idx_gstr2b_purchases_client_fy ON gstr2b_purchases_tags(client_id, financial_year_id);
      CREATE INDEX IF NOT EXISTS idx_gstr2b_purchases_gstr2b ON gstr2b_purchases_tags(gstr2b_id);
      CREATE INDEX IF NOT EXISTS idx_gstr2b_purchases_books ON gstr2b_purchases_tags(books_purchases_id);
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS einvoice_books_tags (
        id SERIAL PRIMARY KEY,
        client_id INTEGER NOT NULL REFERENCES clients(id),
        financial_year_id INTEGER NOT NULL REFERENCES financial_years(id),
        einvoice_id INTEGER NOT NULL,
        books_sales_id INTEGER NOT NULL,
        match_type VARCHAR(20) NOT NULL,
        match_score DECIMAL(5,2),
        match_fields JSONB,
        is_confirmed BOOLEAN DEFAULT false,
        tagged_by INTEGER REFERENCES users(id),
        tagged_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        untagged_at TIMESTAMP,
        untagged_by INTEGER REFERENCES users(id),
        notes TEXT,
        UNIQUE(einvoice_id, books_sales_id)
      );
      CREATE INDEX IF NOT EXISTS idx_einvoice_books_client_fy ON einvoice_books_tags(client_id, financial_year_id);
      CREATE INDEX IF NOT EXISTS idx_einvoice_books_einvoice ON einvoice_books_tags(einvoice_id);
      CREATE INDEX IF NOT EXISTS idx_einvoice_books_sales ON einvoice_books_tags(books_sales_id);
    `);

    await pool.query(`
      ALTER TABLE gstr1_data
        ADD COLUMN IF NOT EXISTS party_gstin VARCHAR(15),
        ADD COLUMN IF NOT EXISTS gstin_id INTEGER REFERENCES client_gstins(id),
        ADD COLUMN IF NOT EXISTS filing_date DATE,
        ADD COLUMN IF NOT EXISTS arn VARCHAR(50),
        ADD COLUMN IF NOT EXISTS fingerprint VARCHAR(255);
    `);

    await pool.query(`
      ALTER TABLE gstr2b_data
        ADD COLUMN IF NOT EXISTS generated_date DATE,
        ADD COLUMN IF NOT EXISTS document_type VARCHAR(20),
        ADD COLUMN IF NOT EXISTS is_rejected BOOLEAN DEFAULT false,
        ADD COLUMN IF NOT EXISTS trade_name VARCHAR(255),
        ADD COLUMN IF NOT EXISTS supplier_filing_period VARCHAR(20),
        ADD COLUMN IF NOT EXISTS supplier_filing_date DATE,
        ADD COLUMN IF NOT EXISTS irn VARCHAR(100),
        ADD COLUMN IF NOT EXISTS irn_date DATE,
        ADD COLUMN IF NOT EXISTS source_type VARCHAR(50),
        ADD COLUMN IF NOT EXISTS ims_status VARCHAR(50),
        ADD COLUMN IF NOT EXISTS note_type VARCHAR(20),
        ADD COLUMN IF NOT EXISTS note_number VARCHAR(100),
        ADD COLUMN IF NOT EXISTS note_date DATE,
        ADD COLUMN IF NOT EXISTS original_invoice_number VARCHAR(100),
        ADD COLUMN IF NOT EXISTS original_invoice_date DATE,
        ADD COLUMN IF NOT EXISTS port_code VARCHAR(20),
        ADD COLUMN IF NOT EXISTS boe_number VARCHAR(100),
        ADD COLUMN IF NOT EXISTS boe_date DATE,
        ADD COLUMN IF NOT EXISTS isd_doc_number VARCHAR(100),
        ADD COLUMN IF NOT EXISTS isd_doc_date DATE,
        ADD COLUMN IF NOT EXISTS isd_doc_type VARCHAR(50),
        ADD COLUMN IF NOT EXISTS gstin_id INTEGER REFERENCES client_gstins(id),
        ADD COLUMN IF NOT EXISTS fingerprint VARCHAR(255);
    `);

    await pool.query(`
      ALTER TABLE IF EXISTS books_sales
        ADD COLUMN IF NOT EXISTS fingerprint VARCHAR(255),
        ADD COLUMN IF NOT EXISTS is_ignored BOOLEAN DEFAULT false,
        ADD COLUMN IF NOT EXISTS ignore_reason TEXT,
        ADD COLUMN IF NOT EXISTS ignored_by INTEGER REFERENCES users(id),
        ADD COLUMN IF NOT EXISTS ignored_at TIMESTAMP;
      CREATE INDEX IF NOT EXISTS idx_books_sales_ignored_scope
        ON books_sales(client_id, financial_year_id, is_ignored);
    `);
  } catch (error) {
    console.error('Ensure tagging schema error:', error);
  }
};

module.exports = { ensureTaggingSchema };

const { Pool } = require('pg');
require('dotenv').config();

const poolConfig = process.env.DATABASE_URL
  ? {
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.DB_SSL === 'false' ? false : { rejectUnauthorized: false },
    }
  : {
      user: process.env.DB_USER || 'postgres',
      host: process.env.DB_HOST || '127.0.0.1',
      database: process.env.DB_NAME || 'gst_reconciliation',
      password: process.env.DB_PASSWORD || 'Sai2.0',
      port: Number(process.env.DB_PORT || 55432),
      ssl: process.env.DB_SSL === 'false' ? false : undefined,
    };

const pool = new Pool(poolConfig);

async function createImportTaggingTables() {
  console.log('🔧 Creating import and tagging tables...\n');

  try {
    // 1. Enhanced uploads table for tracking all Excel imports
    console.log('Creating/updating uploads table...');
    await pool.query(`
      ALTER TABLE uploads ADD COLUMN IF NOT EXISTS original_filename VARCHAR(255);
      ALTER TABLE uploads ADD COLUMN IF NOT EXISTS stored_filename VARCHAR(255);
      ALTER TABLE uploads ADD COLUMN IF NOT EXISTS file_size INTEGER;
      ALTER TABLE uploads ADD COLUMN IF NOT EXISTS file_hash VARCHAR(64);
      ALTER TABLE uploads ADD COLUMN IF NOT EXISTS sheet_name VARCHAR(100);
      ALTER TABLE uploads ADD COLUMN IF NOT EXISTS return_period VARCHAR(20);
      ALTER TABLE uploads ADD COLUMN IF NOT EXISTS gstin_id INTEGER;
      ALTER TABLE uploads ADD COLUMN IF NOT EXISTS validation_errors JSONB;
      ALTER TABLE uploads ADD COLUMN IF NOT EXISTS is_overwrite BOOLEAN DEFAULT false;
      ALTER TABLE uploads ADD COLUMN IF NOT EXISTS previous_upload_id INTEGER;
    `);
    console.log('✓ uploads table updated');

    // 2. Upload validation details table
    console.log('Creating upload_validations table...');
    await pool.query(`
      CREATE TABLE IF NOT EXISTS upload_validations (
        id SERIAL PRIMARY KEY,
        upload_id INTEGER NOT NULL REFERENCES uploads(id) ON DELETE CASCADE,
        row_number INTEGER,
        field_name VARCHAR(100),
        field_value TEXT,
        error_type VARCHAR(50),
        error_message TEXT,
        severity VARCHAR(20) DEFAULT 'error',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS idx_upload_validations_upload ON upload_validations(upload_id);
    `);
    console.log('✓ upload_validations table created');

    // 3. Transaction tagging table for GSTR-1 to Books matching
    console.log('Creating gstr1_books_tags table...');
    await pool.query(`
      CREATE TABLE IF NOT EXISTS gstr1_books_tags (
        id SERIAL PRIMARY KEY,
        client_id INTEGER NOT NULL REFERENCES clients(id),
        financial_year_id INTEGER NOT NULL REFERENCES financial_years(id),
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
        UNIQUE(gstr1_id, books_sales_id)
      );
      CREATE INDEX IF NOT EXISTS idx_gstr1_books_client_fy ON gstr1_books_tags(client_id, financial_year_id);
      CREATE INDEX IF NOT EXISTS idx_gstr1_books_gstr1 ON gstr1_books_tags(gstr1_id);
      CREATE INDEX IF NOT EXISTS idx_gstr1_books_sales ON gstr1_books_tags(books_sales_id);
    `);
    console.log('✓ gstr1_books_tags table created');

    // 4. Transaction tagging table for GSTR-2B to Purchases matching
    console.log('Creating gstr2b_purchases_tags table...');
    await pool.query(`
      CREATE TABLE IF NOT EXISTS gstr2b_purchases_tags (
        id SERIAL PRIMARY KEY,
        client_id INTEGER NOT NULL REFERENCES clients(id),
        financial_year_id INTEGER NOT NULL REFERENCES financial_years(id),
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
        UNIQUE(gstr2b_id, books_purchases_id)
      );
      CREATE INDEX IF NOT EXISTS idx_gstr2b_purchases_client_fy ON gstr2b_purchases_tags(client_id, financial_year_id);
      CREATE INDEX IF NOT EXISTS idx_gstr2b_purchases_gstr2b ON gstr2b_purchases_tags(gstr2b_id);
      CREATE INDEX IF NOT EXISTS idx_gstr2b_purchases_books ON gstr2b_purchases_tags(books_purchases_id);
    `);
    console.log('✓ gstr2b_purchases_tags table created');

    // 4b. Transaction tagging table for E-Invoice to Books matching
    console.log('Creating einvoice_books_tags table...');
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
    console.log('✓ einvoice_books_tags table created');

    // 5. Add gstin_id to data tables if not exists
    console.log('Adding gstin_id columns to data tables...');
    await pool.query(`
      ALTER TABLE gstr1_data ADD COLUMN IF NOT EXISTS gstin_id INTEGER REFERENCES client_gstins(id);
      ALTER TABLE gstr2b_data ADD COLUMN IF NOT EXISTS gstin_id INTEGER REFERENCES client_gstins(id);
      ALTER TABLE gstr3b_data ADD COLUMN IF NOT EXISTS gstin_id INTEGER REFERENCES client_gstins(id);
      ALTER TABLE e_invoice_data ADD COLUMN IF NOT EXISTS gstin_id INTEGER REFERENCES client_gstins(id);
      ALTER TABLE books_sales ADD COLUMN IF NOT EXISTS gstin_id INTEGER REFERENCES client_gstins(id);
      ALTER TABLE books_purchases ADD COLUMN IF NOT EXISTS gstin_id INTEGER REFERENCES client_gstins(id);
    `);
    console.log('✓ gstin_id columns added');

    console.log('\n✅ All tables created successfully!');
    process.exit(0);
  } catch (error) {
    console.error('Error:', error.message);
    process.exit(1);
  }
}

createImportTaggingTables();

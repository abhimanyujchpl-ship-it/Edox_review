const pool = require('../config/database');

const ensureUploadsSchema = async () => {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS uploads (
        id SERIAL PRIMARY KEY,
        client_id INTEGER NOT NULL REFERENCES clients(id),
        financial_year_id INTEGER REFERENCES financial_years(id),
        user_id INTEGER REFERENCES users(id),
        file_name VARCHAR(255) NOT NULL,
        file_type VARCHAR(50),
        upload_type VARCHAR(50) NOT NULL,
        status VARCHAR(30) DEFAULT 'processing',
        error_message TEXT,
        records_processed INTEGER DEFAULT 0,
        records_success INTEGER DEFAULT 0,
        records_failed INTEGER DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await pool.query(`
      ALTER TABLE uploads ADD COLUMN IF NOT EXISTS original_filename VARCHAR(255);
      ALTER TABLE uploads ADD COLUMN IF NOT EXISTS stored_filename VARCHAR(255);
      ALTER TABLE uploads ADD COLUMN IF NOT EXISTS file_size INTEGER;
      ALTER TABLE uploads ADD COLUMN IF NOT EXISTS return_period VARCHAR(20);
      ALTER TABLE uploads ADD COLUMN IF NOT EXISTS is_overwrite BOOLEAN DEFAULT false;
    `);

    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_uploads_client_fy 
      ON uploads(client_id, financial_year_id);
    `);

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
    `);

    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_upload_validations_upload 
      ON upload_validations(upload_id);
    `);
  } catch (error) {
    console.error('Uploads schema ensure error:', error);
  }
};

module.exports = { ensureUploadsSchema };

const { Pool } = require('pg');

const pool = new Pool({
  user: 'postgres',
  host: 'localhost',
  database: 'gst_reconciliation',
  password: 'Sai2.0',
  port: 55432,
});

async function fixDatabase() {
  try {
    // 1. Create uploads table for audit trail
    console.log('Creating uploads table...');
    await pool.query(`
      CREATE TABLE IF NOT EXISTS uploads (
        id SERIAL PRIMARY KEY,
        client_id INTEGER NOT NULL REFERENCES clients(id),
        financial_year_id INTEGER REFERENCES financial_years(id),
        user_id INTEGER REFERENCES users(id),
        file_name VARCHAR(255) NOT NULL,
        file_type VARCHAR(50),
        upload_type VARCHAR(50) NOT NULL,
        status VARCHAR(20) DEFAULT 'processing',
        error_message TEXT,
        records_processed INTEGER DEFAULT 0,
        records_success INTEGER DEFAULT 0,
        records_failed INTEGER DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    console.log('✓ Uploads table created');

    // Create index for faster queries
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_uploads_client_fy 
      ON uploads(client_id, financial_year_id);
    `);
    console.log('✓ Uploads index created');

    console.log('\nAll fixes applied successfully!');
    process.exit(0);
  } catch (error) {
    console.error('Error:', error.message);
    process.exit(1);
  }
}

fixDatabase();

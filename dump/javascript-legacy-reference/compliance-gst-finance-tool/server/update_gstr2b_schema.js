const pool = require('./config/database');

(async () => {
  try {
    console.log('Updating GSTR-2B schema...');
    
    // Add new columns for GSTR-2B document types
    const alterQueries = [
      `ALTER TABLE gstr2b_data ADD COLUMN IF NOT EXISTS document_type VARCHAR(50) DEFAULT 'B2B'`,
      `ALTER TABLE gstr2b_data ADD COLUMN IF NOT EXISTS trade_name VARCHAR(255)`,
      `ALTER TABLE gstr2b_data ADD COLUMN IF NOT EXISTS supplier_filing_period VARCHAR(10)`,
      `ALTER TABLE gstr2b_data ADD COLUMN IF NOT EXISTS supplier_filing_date DATE`,
      `ALTER TABLE gstr2b_data ADD COLUMN IF NOT EXISTS irn VARCHAR(100)`,
      `ALTER TABLE gstr2b_data ADD COLUMN IF NOT EXISTS irn_date DATE`,
      `ALTER TABLE gstr2b_data ADD COLUMN IF NOT EXISTS source_type VARCHAR(50)`,
      `ALTER TABLE gstr2b_data ADD COLUMN IF NOT EXISTS ims_status VARCHAR(10)`,
      `ALTER TABLE gstr2b_data ADD COLUMN IF NOT EXISTS note_type VARCHAR(20)`,
      `ALTER TABLE gstr2b_data ADD COLUMN IF NOT EXISTS note_number VARCHAR(100)`,
      `ALTER TABLE gstr2b_data ADD COLUMN IF NOT EXISTS note_date DATE`,
      `ALTER TABLE gstr2b_data ADD COLUMN IF NOT EXISTS original_invoice_number VARCHAR(100)`,
      `ALTER TABLE gstr2b_data ADD COLUMN IF NOT EXISTS original_invoice_date DATE`,
      `ALTER TABLE gstr2b_data ADD COLUMN IF NOT EXISTS port_code VARCHAR(20)`,
      `ALTER TABLE gstr2b_data ADD COLUMN IF NOT EXISTS boe_number VARCHAR(100)`,
      `ALTER TABLE gstr2b_data ADD COLUMN IF NOT EXISTS boe_date DATE`,
      `ALTER TABLE gstr2b_data ADD COLUMN IF NOT EXISTS isd_doc_number VARCHAR(100)`,
      `ALTER TABLE gstr2b_data ADD COLUMN IF NOT EXISTS isd_doc_date DATE`,
      `ALTER TABLE gstr2b_data ADD COLUMN IF NOT EXISTS isd_doc_type VARCHAR(20)`,
      `ALTER TABLE gstr2b_data ADD COLUMN IF NOT EXISTS amendment_type VARCHAR(50)`,
      `ALTER TABLE gstr2b_data ADD COLUMN IF NOT EXISTS is_rejected BOOLEAN DEFAULT FALSE`,
      `ALTER TABLE gstr2b_data ADD COLUMN IF NOT EXISTS generated_date DATE`,
    ];
    
    for (const query of alterQueries) {
      try {
        await pool.query(query);
        console.log('✓', query.substring(0, 60) + '...');
      } catch (err) {
        if (!err.message.includes('already exists')) {
          console.error('✗', err.message);
        }
      }
    }
    
    // Create index for document_type
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_gstr2b_document_type ON gstr2b_data(document_type)`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_gstr2b_is_rejected ON gstr2b_data(is_rejected)`);
    
    console.log('\n✅ Schema updated successfully!');
    
    // Verify columns
    const result = await pool.query(`
      SELECT column_name, data_type 
      FROM information_schema.columns 
      WHERE table_name = 'gstr2b_data' 
      ORDER BY ordinal_position
    `);
    console.log('\nCurrent GSTR2B columns:');
    result.rows.forEach(r => console.log(`  - ${r.column_name}: ${r.data_type}`));
    
  } catch (err) {
    console.error('Error:', err.message);
  } finally {
    await pool.end();
  }
})();

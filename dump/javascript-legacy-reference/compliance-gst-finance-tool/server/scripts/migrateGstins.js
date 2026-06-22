const pool = require('../config/database');

async function migrate() {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS client_gstins (
        id SERIAL PRIMARY KEY,
        client_id INTEGER REFERENCES clients(id) ON DELETE CASCADE,
        gstin VARCHAR(15) NOT NULL,
        trade_name VARCHAR(255),
        state VARCHAR(100),
        state_code VARCHAR(2),
        is_primary BOOLEAN DEFAULT false,
        is_active BOOLEAN DEFAULT true,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(client_id, gstin)
      );
    `);
    console.log('✅ client_gstins table created');

    // Migrate existing client GSTINs into the new table
    const clients = await pool.query(`SELECT id, gstin, trade_name, state, state_code FROM clients WHERE gstin IS NOT NULL AND gstin != ''`);
    for (const c of clients.rows) {
      await pool.query(
        `INSERT INTO client_gstins (client_id, gstin, trade_name, state, state_code, is_primary)
         VALUES ($1, $2, $3, $4, $5, true)
         ON CONFLICT (client_id, gstin) DO NOTHING`,
        [c.id, c.gstin, c.trade_name, c.state, c.state_code]
      );
    }
    console.log(`✅ Migrated ${clients.rows.length} existing GSTINs`);

    pool.end();
  } catch (error) {
    console.error('❌ Migration failed:', error);
    pool.end();
    process.exit(1);
  }
}

migrate();

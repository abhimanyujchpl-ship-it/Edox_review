const pool = require('../config/database');

async function verify() {
  try {
    // Check tables
    const tables = await pool.query(`
      SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename
    `);
    console.log('📋 Tables:', tables.rows.map(t => t.tablename).join(', '));
    
    // Check clients
    const clients = await pool.query('SELECT id, name, gstin FROM clients');
    console.log('\n👥 Clients:');
    clients.rows.forEach(c => console.log('  -', c.id, c.name, c.gstin));
    
    // Check GSTR-1 data by period
    const gstr1 = await pool.query(`
      SELECT return_period, COUNT(*) as count 
      FROM gstr1_data 
      GROUP BY return_period 
      ORDER BY return_period
    `);
    console.log('\n📊 GSTR-1 Data by Period:');
    gstr1.rows.forEach(r => console.log('  -', r.return_period, ':', r.count, 'records'));
    
    // Check GSTR-3B data by period
    const gstr3b = await pool.query(`
      SELECT return_period, COUNT(*) as count 
      FROM gstr3b_data 
      GROUP BY return_period 
      ORDER BY return_period
    `);
    console.log('\n📊 GSTR-3B Data by Period:');
    gstr3b.rows.forEach(r => console.log('  -', r.return_period, ':', r.count, 'records'));
    
    // Check books sales by period
    const sales = await pool.query(`
      SELECT return_period, COUNT(*) as count 
      FROM books_sales 
      GROUP BY return_period 
      ORDER BY return_period
    `);
    console.log('\n📊 Books Sales by Period:');
    sales.rows.forEach(r => console.log('  -', r.return_period || 'NULL', ':', r.count, 'records'));
    
    pool.end();
  } catch (error) {
    console.error('Error:', error.message);
    pool.end();
  }
}

verify();

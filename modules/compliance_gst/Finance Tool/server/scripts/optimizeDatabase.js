const pool = require('../config/database');

/**
 * Database Optimization Script
 * Adds indexes for better query performance with large datasets
 */
async function optimizeDatabase() {
  console.log('🚀 Starting database optimization...\n');

  try {
    // =====================================
    // 1. GSTR-1 DATA INDEXES
    // =====================================
    console.log('📊 Adding indexes to gstr1_data...');
    
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_gstr1_client_fy ON gstr1_data(client_id, financial_year_id);
      CREATE INDEX IF NOT EXISTS idx_gstr1_return_period ON gstr1_data(return_period);
      CREATE INDEX IF NOT EXISTS idx_gstr1_client_fy_period ON gstr1_data(client_id, financial_year_id, return_period);
      CREATE INDEX IF NOT EXISTS idx_gstr1_invoice_number ON gstr1_data(invoice_number);
      CREATE INDEX IF NOT EXISTS idx_gstr1_receiver_gstin ON gstr1_data(receiver_gstin);
      CREATE INDEX IF NOT EXISTS idx_gstr1_invoice_date ON gstr1_data(invoice_date);
      CREATE INDEX IF NOT EXISTS idx_gstr1_composite ON gstr1_data(client_id, financial_year_id, return_period, invoice_type);
    `);
    console.log('✅ gstr1_data indexes created');

    // =====================================
    // 2. GSTR-2B DATA INDEXES
    // =====================================
    console.log('📊 Adding indexes to gstr2b_data...');
    
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_gstr2b_client_fy ON gstr2b_data(client_id, financial_year_id);
      CREATE INDEX IF NOT EXISTS idx_gstr2b_return_period ON gstr2b_data(return_period);
      CREATE INDEX IF NOT EXISTS idx_gstr2b_client_fy_period ON gstr2b_data(client_id, financial_year_id, return_period);
      CREATE INDEX IF NOT EXISTS idx_gstr2b_invoice_number ON gstr2b_data(invoice_number);
      CREATE INDEX IF NOT EXISTS idx_gstr2b_supplier_gstin ON gstr2b_data(supplier_gstin);
      CREATE INDEX IF NOT EXISTS idx_gstr2b_invoice_date ON gstr2b_data(invoice_date);
      CREATE INDEX IF NOT EXISTS idx_gstr2b_composite ON gstr2b_data(client_id, financial_year_id, return_period);
    `);
    console.log('✅ gstr2b_data indexes created');

    // =====================================
    // 3. BOOKS SALES INDEXES
    // =====================================
    console.log('📊 Adding indexes to books_sales...');
    
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_books_sales_client_fy ON books_sales(client_id, financial_year_id);
      CREATE INDEX IF NOT EXISTS idx_books_sales_return_period ON books_sales(return_period);
      CREATE INDEX IF NOT EXISTS idx_books_sales_client_fy_period ON books_sales(client_id, financial_year_id, return_period);
      CREATE INDEX IF NOT EXISTS idx_books_sales_invoice_number ON books_sales(invoice_number);
      CREATE INDEX IF NOT EXISTS idx_books_sales_customer_gstin ON books_sales(customer_gstin);
      CREATE INDEX IF NOT EXISTS idx_books_sales_invoice_date ON books_sales(invoice_date);
      CREATE INDEX IF NOT EXISTS idx_books_sales_composite ON books_sales(client_id, financial_year_id, return_period, invoice_type);
    `);
    console.log('✅ books_sales indexes created');

    // =====================================
    // 4. BOOKS PURCHASES INDEXES
    // =====================================
    console.log('📊 Adding indexes to books_purchases...');
    
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_books_purchases_client_fy ON books_purchases(client_id, financial_year_id);
      CREATE INDEX IF NOT EXISTS idx_books_purchases_return_period ON books_purchases(return_period);
      CREATE INDEX IF NOT EXISTS idx_books_purchases_client_fy_period ON books_purchases(client_id, financial_year_id, return_period);
      CREATE INDEX IF NOT EXISTS idx_books_purchases_invoice_number ON books_purchases(invoice_number);
      CREATE INDEX IF NOT EXISTS idx_books_purchases_supplier_gstin ON books_purchases(supplier_gstin);
      CREATE INDEX IF NOT EXISTS idx_books_purchases_invoice_date ON books_purchases(invoice_date);
    `);
    console.log('✅ books_purchases indexes created');

    // =====================================
    // 5. E-INVOICE DATA INDEXES
    // =====================================
    console.log('📊 Adding indexes to e_invoice_data...');
    
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_einvoice_client_fy ON e_invoice_data(client_id, financial_year_id);
      CREATE INDEX IF NOT EXISTS idx_einvoice_return_period ON e_invoice_data(return_period);
      CREATE INDEX IF NOT EXISTS idx_einvoice_client_fy_period ON e_invoice_data(client_id, financial_year_id, return_period);
      CREATE INDEX IF NOT EXISTS idx_einvoice_invoice_number ON e_invoice_data(invoice_number);
      CREATE INDEX IF NOT EXISTS idx_einvoice_receiver_gstin ON e_invoice_data(receiver_gstin);
    `);
    console.log('✅ e_invoice_data indexes created');

    // =====================================
    // 6. TAGGING TABLES INDEXES
    // =====================================
    console.log('📊 Adding indexes to tagging tables...');
    
    try {
      await pool.query(`
        CREATE INDEX IF NOT EXISTS idx_gstr1_books_tags_client_fy ON gstr1_books_tags(client_id, financial_year_id);
        CREATE INDEX IF NOT EXISTS idx_gstr1_books_tags_gstr1 ON gstr1_books_tags(gstr1_id);
        CREATE INDEX IF NOT EXISTS idx_gstr1_books_tags_books ON gstr1_books_tags(books_sales_id);
        CREATE INDEX IF NOT EXISTS idx_gstr1_books_tags_confirmed ON gstr1_books_tags(is_confirmed);
      `);
      console.log('✅ gstr1_books_tags indexes created');
    } catch (e) {
      console.log('⚠️ gstr1_books_tags table may not exist, skipping...');
    }
    
    try {
      await pool.query(`
        CREATE INDEX IF NOT EXISTS idx_gstr2b_books_tags_client_fy ON gstr2b_books_tags(client_id, financial_year_id);
        CREATE INDEX IF NOT EXISTS idx_gstr2b_books_tags_gstr2b ON gstr2b_books_tags(gstr2b_id);
        CREATE INDEX IF NOT EXISTS idx_gstr2b_books_tags_books ON gstr2b_books_tags(books_purchases_id);
        CREATE INDEX IF NOT EXISTS idx_gstr2b_books_tags_confirmed ON gstr2b_books_tags(is_confirmed);
      `);
      console.log('✅ gstr2b_books_tags indexes created');
    } catch (e) {
      console.log('⚠️ gstr2b_books_tags table may not exist, skipping...');
    }
    
    try {
      await pool.query(`
        CREATE INDEX IF NOT EXISTS idx_einvoice_books_tags_client_fy ON einvoice_books_tags(client_id, financial_year_id);
        CREATE INDEX IF NOT EXISTS idx_einvoice_books_tags_einvoice ON einvoice_books_tags(einvoice_id);
        CREATE INDEX IF NOT EXISTS idx_einvoice_books_tags_books ON einvoice_books_tags(books_sales_id);
      `);
      console.log('✅ einvoice_books_tags indexes created');
    } catch (e) {
      console.log('⚠️ einvoice_books_tags table may not exist, skipping...');
    }

    // =====================================
    // 7. GSTR-3B DATA INDEXES
    // =====================================
    console.log('📊 Adding indexes to gstr3b_data...');
    
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_gstr3b_client_fy ON gstr3b_data(client_id, financial_year_id);
      CREATE INDEX IF NOT EXISTS idx_gstr3b_return_period ON gstr3b_data(return_period);
      CREATE INDEX IF NOT EXISTS idx_gstr3b_client_fy_period ON gstr3b_data(client_id, financial_year_id, return_period);
    `);
    console.log('✅ gstr3b_data indexes created');

    // =====================================
    // 8. ANALYZE TABLES
    // =====================================
    console.log('\n📊 Running ANALYZE to update statistics...');
    
    await pool.query(`ANALYZE gstr1_data;`);
    await pool.query(`ANALYZE gstr2b_data;`);
    await pool.query(`ANALYZE books_sales;`);
    await pool.query(`ANALYZE books_purchases;`);
    await pool.query(`ANALYZE e_invoice_data;`);
    await pool.query(`ANALYZE gstr3b_data;`);
    console.log('✅ Table statistics updated');

    console.log('\n✨ Database optimization completed successfully!');
    
    await pool.end();
    process.exit(0);
  } catch (error) {
    console.error('❌ Error optimizing database:', error);
    await pool.end();
    process.exit(1);
  }
}

optimizeDatabase();

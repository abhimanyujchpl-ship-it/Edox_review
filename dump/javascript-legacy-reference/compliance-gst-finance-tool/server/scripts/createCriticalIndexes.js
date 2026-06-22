/**
 * Critical Database Indexes for Performance
 * 
 * Run this script against your Supabase database to drastically improve query performance.
 * These indexes are essential for handling large datasets.
 * 
 * Usage: 
 *   node server/scripts/createCriticalIndexes.js
 *   
 * Or manually run the SQL in Supabase SQL Editor.
 */

const pool = require('../config/database');

const createIndexes = async () => {
  console.log('🚀 Creating critical performance indexes...\n');
  
  const indexes = [
    // === COMPOSITE INDEXES FOR COMMON QUERIES ===
    // These are the most critical - used in almost every API call
    {
      name: 'idx_gstr1_client_fy_period',
      sql: `CREATE INDEX IF NOT EXISTS idx_gstr1_client_fy_period 
            ON gstr1_data (client_id, financial_year_id, return_period)`
    },
    {
      name: 'idx_gstr2b_client_fy_period',
      sql: `CREATE INDEX IF NOT EXISTS idx_gstr2b_client_fy_period 
            ON gstr2b_data (client_id, financial_year_id, return_period)`
    },
    {
      name: 'idx_gstr3b_client_fy_period',
      sql: `CREATE INDEX IF NOT EXISTS idx_gstr3b_client_fy_period 
            ON gstr3b_data (client_id, financial_year_id, return_period)`
    },
    {
      name: 'idx_books_sales_client_fy_period',
      sql: `CREATE INDEX IF NOT EXISTS idx_books_sales_client_fy_period 
            ON books_sales (client_id, financial_year_id, return_period)`
    },
    {
      name: 'idx_books_purchases_client_fy_period',
      sql: `CREATE INDEX IF NOT EXISTS idx_books_purchases_client_fy_period 
            ON books_purchases (client_id, financial_year_id, return_period)`
    },
    
    // === INDEXES FOR ACCESS CONTROL QUERIES ===
    {
      name: 'idx_workspace_members_user',
      sql: `CREATE INDEX IF NOT EXISTS idx_workspace_members_user 
            ON workspace_members (user_id, workspace_id)`
    },
    {
      name: 'idx_workspace_members_workspace',
      sql: `CREATE INDEX IF NOT EXISTS idx_workspace_members_workspace 
            ON workspace_members (workspace_id, user_id)`
    },
    {
      name: 'idx_clients_workspace',
      sql: `CREATE INDEX IF NOT EXISTS idx_clients_workspace 
            ON clients (workspace_id)`
    },
    {
      name: 'idx_financial_years_client',
      sql: `CREATE INDEX IF NOT EXISTS idx_financial_years_client 
            ON financial_years (client_id)`
    },
    
    // === INDEXES FOR GSTIN LOOKUPS ===
    {
      name: 'idx_client_gstins_client',
      sql: `CREATE INDEX IF NOT EXISTS idx_client_gstins_client 
            ON client_gstins (client_id)`
    },
    {
      name: 'idx_gstr1_gstin_id',
      sql: `CREATE INDEX IF NOT EXISTS idx_gstr1_gstin_id 
            ON gstr1_data (gstin_id) WHERE gstin_id IS NOT NULL`
    },
    {
      name: 'idx_gstr2b_gstin_id',
      sql: `CREATE INDEX IF NOT EXISTS idx_gstr2b_gstin_id 
            ON gstr2b_data (gstin_id) WHERE gstin_id IS NOT NULL`
    },
    
    // === INDEXES FOR RECONCILIATION JOINS ===
    // Used in dashboard matched counts and reconciliation reports
    {
      name: 'idx_gstr1_invoice_taxable',
      sql: `CREATE INDEX IF NOT EXISTS idx_gstr1_invoice_taxable 
            ON gstr1_data (client_id, financial_year_id, UPPER(invoice_number), taxable_value)`
    },
    {
      name: 'idx_books_sales_invoice_taxable',
      sql: `CREATE INDEX IF NOT EXISTS idx_books_sales_invoice_taxable 
            ON books_sales (client_id, financial_year_id, UPPER(invoice_number), taxable_value)`
    },
    {
      name: 'idx_gstr2b_supplier_invoice',
      sql: `CREATE INDEX IF NOT EXISTS idx_gstr2b_supplier_invoice 
            ON gstr2b_data (client_id, financial_year_id, UPPER(supplier_gstin), UPPER(invoice_number))`
    },
    {
      name: 'idx_books_purchases_supplier_invoice',
      sql: `CREATE INDEX IF NOT EXISTS idx_books_purchases_supplier_invoice 
            ON books_purchases (client_id, financial_year_id, UPPER(supplier_gstin), UPPER(invoice_number))`
    },
    
    // === INDEX FOR USER LOGIN ===
    {
      name: 'idx_users_email',
      sql: `CREATE INDEX IF NOT EXISTS idx_users_email ON users (LOWER(email))`
    },
  ];
  
  let created = 0;
  let failed = 0;
  
  for (const index of indexes) {
    try {
      await pool.query(index.sql);
      console.log(`✅ ${index.name}`);
      created++;
    } catch (err) {
      // Check if it's just a "table doesn't exist" error
      if (err.message.includes('does not exist')) {
        console.log(`⏭️  ${index.name} - table not found, skipping`);
      } else {
        console.log(`❌ ${index.name}: ${err.message}`);
        failed++;
      }
    }
  }
  
  console.log(`\n📊 Summary: ${created} created, ${failed} failed\n`);
  
  // Analyze tables to update statistics
  console.log('📈 Updating table statistics...');
  const tables = ['gstr1_data', 'gstr2b_data', 'gstr3b_data', 'books_sales', 'books_purchases', 
                  'clients', 'financial_years', 'workspace_members', 'users'];
  
  for (const table of tables) {
    try {
      await pool.query(`ANALYZE ${table}`);
      console.log(`   ✅ Analyzed ${table}`);
    } catch (err) {
      // Table might not exist
    }
  }
  
  console.log('\n✨ Done! Indexes will significantly improve query performance.\n');
  process.exit(0);
};

createIndexes().catch(err => {
  console.error('Error:', err);
  process.exit(1);
});

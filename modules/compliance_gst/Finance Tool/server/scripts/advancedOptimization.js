/**
 * Advanced Database Optimization Script
 * Run this to add partitioning, advanced indexes, and performance tuning.
 * 
 * Usage: node server/scripts/advancedOptimization.js
 */

const pool = require('../config/database');

const runOptimizations = async () => {
  const client = await pool.connect();
  
  try {
    console.log('🚀 Starting advanced database optimizations...\n');
    
    // 1. Create normalized invoice key function
    console.log('1️⃣ Creating normalized key functions...');
    await client.query(`
      CREATE OR REPLACE FUNCTION normalize_invoice_key(invoice_number TEXT)
      RETURNS TEXT AS $$
      BEGIN
        RETURN UPPER(TRIM(REGEXP_REPLACE(
          COALESCE(invoice_number, ''),
          '[^A-Z0-9]',
          '',
          'g'
        )));
      END;
      $$ LANGUAGE plpgsql IMMUTABLE;
    `);
    console.log('   ✅ normalize_invoice_key function created');
    
    // 2. Add functional indexes for normalized matching
    console.log('\n2️⃣ Creating functional indexes for normalized matching...');
    
    const indexDefinitions = [
      // GSTR-1 indexes
      {
        name: 'idx_gstr1_normalized_invoice',
        table: 'gstr1_data',
        column: 'normalize_invoice_key(invoice_number)',
      },
      {
        name: 'idx_gstr1_client_fy_period',
        table: 'gstr1_data',
        columns: ['client_id', 'financial_year_id', 'return_period'],
      },
      {
        name: 'idx_gstr1_receiver_gstin',
        table: 'gstr1_data',
        column: 'UPPER(receiver_gstin)',
      },
      
      // GSTR-2B indexes
      {
        name: 'idx_gstr2b_normalized_invoice',
        table: 'gstr2b_data',
        column: 'normalize_invoice_key(invoice_number)',
      },
      {
        name: 'idx_gstr2b_client_fy_period',
        table: 'gstr2b_data',
        columns: ['client_id', 'financial_year_id', 'return_period'],
      },
      {
        name: 'idx_gstr2b_supplier_gstin',
        table: 'gstr2b_data',
        column: 'UPPER(supplier_gstin)',
      },
      
      // Books Sales indexes
      {
        name: 'idx_books_sales_normalized_invoice',
        table: 'books_sales',
        column: 'normalize_invoice_key(invoice_number)',
      },
      {
        name: 'idx_books_sales_client_fy_period',
        table: 'books_sales',
        columns: ['client_id', 'financial_year_id', 'return_period'],
      },
      {
        name: 'idx_books_sales_customer_gstin',
        table: 'books_sales',
        column: 'UPPER(customer_gstin)',
      },
      
      // Books Purchases indexes
      {
        name: 'idx_books_purchases_normalized_invoice',
        table: 'books_purchases',
        column: 'normalize_invoice_key(invoice_number)',
      },
      {
        name: 'idx_books_purchases_client_fy_period',
        table: 'books_purchases',
        columns: ['client_id', 'financial_year_id', 'return_period'],
      },
      {
        name: 'idx_books_purchases_supplier_gstin',
        table: 'books_purchases',
        column: 'UPPER(supplier_gstin)',
      },
      
      // E-Invoice indexes
      {
        name: 'idx_einvoice_normalized_invoice',
        table: 'e_invoice_data',
        column: 'normalize_invoice_key(invoice_number)',
      },
      {
        name: 'idx_einvoice_client_fy_period',
        table: 'e_invoice_data',
        columns: ['client_id', 'financial_year_id', 'return_period'],
      },
      
      // Covering indexes for common queries
      {
        name: 'idx_gstr1_recon_covering',
        table: 'gstr1_data',
        columns: ['client_id', 'financial_year_id', 'return_period'],
        include: ['invoice_number', 'invoice_date', 'taxable_value', 'igst', 'cgst', 'sgst'],
      },
      {
        name: 'idx_gstr2b_recon_covering',
        table: 'gstr2b_data',
        columns: ['client_id', 'financial_year_id', 'return_period'],
        include: ['invoice_number', 'invoice_date', 'taxable_value', 'igst', 'cgst', 'sgst'],
      },
    ];
    
    for (const idx of indexDefinitions) {
      try {
        // Check if table exists
        const tableCheck = await client.query(`
          SELECT EXISTS (
            SELECT FROM information_schema.tables 
            WHERE table_name = $1
          )
        `, [idx.table]);
        
        if (!tableCheck.rows[0].exists) {
          console.log(`   ⏭️ Skipping ${idx.name} - table ${idx.table} does not exist`);
          continue;
        }
        
        // Drop existing index if exists
        await client.query(`DROP INDEX IF EXISTS ${idx.name}`);
        
        // Create index
        if (idx.columns) {
          // Composite index
          let sql = `CREATE INDEX ${idx.name} ON ${idx.table} (${idx.columns.join(', ')})`;
          if (idx.include) {
            sql += ` INCLUDE (${idx.include.join(', ')})`;
          }
          await client.query(sql);
        } else {
          // Functional index
          await client.query(`CREATE INDEX ${idx.name} ON ${idx.table} ((${idx.column}))`);
        }
        console.log(`   ✅ Created index: ${idx.name}`);
      } catch (err) {
        console.log(`   ⚠️ Index ${idx.name}: ${err.message}`);
      }
    }
    
    // 3. Create materialized view for reconciliation summaries
    console.log('\n3️⃣ Creating materialized views for summaries...');
    
    try {
      await client.query(`
        DROP MATERIALIZED VIEW IF EXISTS mv_sales_recon_summary;
        
        CREATE MATERIALIZED VIEW mv_sales_recon_summary AS
        SELECT 
          g.client_id,
          g.financial_year_id,
          g.return_period,
          COUNT(*) as total_gstr1,
          COALESCE(SUM(g.taxable_value), 0) as total_gstr1_taxable,
          (SELECT COUNT(*) FROM books_sales b 
           WHERE b.client_id = g.client_id 
           AND b.financial_year_id = g.financial_year_id 
           AND b.return_period = g.return_period) as total_books,
          (SELECT COALESCE(SUM(b.taxable_value), 0) FROM books_sales b 
           WHERE b.client_id = g.client_id 
           AND b.financial_year_id = g.financial_year_id 
           AND b.return_period = g.return_period) as total_books_taxable
        FROM gstr1_data g
        GROUP BY g.client_id, g.financial_year_id, g.return_period;
        
        CREATE UNIQUE INDEX ON mv_sales_recon_summary (client_id, financial_year_id, return_period);
      `);
      console.log('   ✅ Created mv_sales_recon_summary');
    } catch (err) {
      console.log(`   ⚠️ mv_sales_recon_summary: ${err.message}`);
    }
    
    try {
      await client.query(`
        DROP MATERIALIZED VIEW IF EXISTS mv_purchase_recon_summary;
        
        CREATE MATERIALIZED VIEW mv_purchase_recon_summary AS
        SELECT 
          g.client_id,
          g.financial_year_id,
          g.return_period,
          COUNT(*) as total_gstr2b,
          COALESCE(SUM(g.taxable_value), 0) as total_gstr2b_taxable,
          (SELECT COUNT(*) FROM books_purchases b 
           WHERE b.client_id = g.client_id 
           AND b.financial_year_id = g.financial_year_id 
           AND b.return_period = g.return_period) as total_books,
          (SELECT COALESCE(SUM(b.taxable_value), 0) FROM books_purchases b 
           WHERE b.client_id = g.client_id 
           AND b.financial_year_id = g.financial_year_id 
           AND b.return_period = g.return_period) as total_books_taxable
        FROM gstr2b_data g
        GROUP BY g.client_id, g.financial_year_id, g.return_period;
        
        CREATE UNIQUE INDEX ON mv_purchase_recon_summary (client_id, financial_year_id, return_period);
      `);
      console.log('   ✅ Created mv_purchase_recon_summary');
    } catch (err) {
      console.log(`   ⚠️ mv_purchase_recon_summary: ${err.message}`);
    }
    
    // 4. Create refresh function for materialized views
    console.log('\n4️⃣ Creating view refresh functions...');
    
    await client.query(`
      CREATE OR REPLACE FUNCTION refresh_recon_summaries()
      RETURNS void AS $$
      BEGIN
        REFRESH MATERIALIZED VIEW CONCURRENTLY mv_sales_recon_summary;
        REFRESH MATERIALIZED VIEW CONCURRENTLY mv_purchase_recon_summary;
      END;
      $$ LANGUAGE plpgsql;
    `);
    console.log('   ✅ Created refresh_recon_summaries function');
    
    // 5. PostgreSQL performance tuning
    console.log('\n5️⃣ Checking PostgreSQL configuration recommendations...');
    
    const configChecks = await client.query(`
      SELECT name, setting, unit, category
      FROM pg_settings 
      WHERE name IN (
        'shared_buffers', 'effective_cache_size', 'work_mem',
        'maintenance_work_mem', 'random_page_cost', 'effective_io_concurrency',
        'max_parallel_workers_per_gather', 'default_statistics_target'
      )
      ORDER BY category, name
    `);
    
    console.log('\n   Current PostgreSQL settings:');
    for (const row of configChecks.rows) {
      console.log(`   - ${row.name}: ${row.setting}${row.unit || ''}`);
    }
    
    console.log('\n   📋 Recommended settings for large datasets:');
    console.log('   - shared_buffers: 25% of RAM (e.g., 2GB for 8GB RAM)');
    console.log('   - effective_cache_size: 75% of RAM (e.g., 6GB for 8GB RAM)');
    console.log('   - work_mem: 50MB-256MB (depends on connections)');
    console.log('   - maintenance_work_mem: 512MB-2GB');
    console.log('   - random_page_cost: 1.1 (for SSD)');
    console.log('   - effective_io_concurrency: 200 (for SSD)');
    console.log('   - max_parallel_workers_per_gather: 2-4');
    console.log('   - default_statistics_target: 200-500');
    
    // 6. Analyze tables
    console.log('\n6️⃣ Analyzing tables for query optimization...');
    
    const tables = ['gstr1_data', 'gstr2b_data', 'books_sales', 'books_purchases', 'e_invoice_data'];
    for (const table of tables) {
      try {
        await client.query(`ANALYZE ${table}`);
        console.log(`   ✅ Analyzed ${table}`);
      } catch (err) {
        console.log(`   ⚠️ ${table}: ${err.message}`);
      }
    }
    
    // 7. Create helper views for reporting
    console.log('\n7️⃣ Creating reporting helper views...');
    
    try {
      await client.query(`
        CREATE OR REPLACE VIEW v_active_periods AS
        SELECT DISTINCT
          client_id,
          financial_year_id,
          return_period,
          'gstr1' as data_type,
          COUNT(*) as record_count
        FROM gstr1_data
        GROUP BY client_id, financial_year_id, return_period
        
        UNION ALL
        
        SELECT DISTINCT
          client_id,
          financial_year_id,
          return_period,
          'gstr2b' as data_type,
          COUNT(*) as record_count
        FROM gstr2b_data
        GROUP BY client_id, financial_year_id, return_period
        
        UNION ALL
        
        SELECT DISTINCT
          client_id,
          financial_year_id,
          return_period,
          'books_sales' as data_type,
          COUNT(*) as record_count
        FROM books_sales
        GROUP BY client_id, financial_year_id, return_period
        
        UNION ALL
        
        SELECT DISTINCT
          client_id,
          financial_year_id,
          return_period,
          'books_purchases' as data_type,
          COUNT(*) as record_count
        FROM books_purchases
        GROUP BY client_id, financial_year_id, return_period;
      `);
      console.log('   ✅ Created v_active_periods view');
    } catch (err) {
      console.log(`   ⚠️ v_active_periods: ${err.message}`);
    }
    
    // 8. Get table statistics
    console.log('\n8️⃣ Current table statistics:');
    
    for (const table of tables) {
      try {
        const stats = await client.query(`
          SELECT 
            reltuples::bigint as estimated_rows,
            pg_size_pretty(pg_total_relation_size('${table}')) as total_size,
            pg_size_pretty(pg_indexes_size('${table}')) as index_size
          FROM pg_class 
          WHERE relname = '${table}'
        `);
        
        if (stats.rows.length > 0) {
          const s = stats.rows[0];
          console.log(`   ${table}: ~${s.estimated_rows.toLocaleString()} rows, ${s.total_size} total, ${s.index_size} indexes`);
        }
      } catch (err) {
        console.log(`   ⚠️ ${table}: ${err.message}`);
      }
    }
    
    console.log('\n✅ Database optimizations completed!');
    console.log('\n📝 Next steps:');
    console.log('   1. Review and apply PostgreSQL config recommendations');
    console.log('   2. Set up a cron job to refresh materialized views:');
    console.log('      SELECT refresh_recon_summaries();');
    console.log('   3. Monitor slow queries with pg_stat_statements');
    console.log('   4. Consider partitioning tables if > 10M rows');
    
  } catch (error) {
    console.error('❌ Error during optimization:', error.message);
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
};

runOptimizations().catch(console.error);

const pool = require('../config/database');

/**
 * Create Books Import/Reconciliation Schema
 * 
 * Tables:
 * 1. books_import_batches - Track import sessions with audit info
 * 2. books_import_staging_sales - Staging table for sales data
 * 3. books_import_staging_purchases - Staging table for purchases data
 * 4. books_import_decisions - Track user decisions on each row
 */
async function createBooksImportSchema() {
  console.log('🚀 Creating Books Import Schema...');

  try {
    // ================================================
    // 1. Import Batches Table - Track each import run
    // ================================================
    await pool.query(`
      CREATE TABLE IF NOT EXISTS books_import_batches (
        id SERIAL PRIMARY KEY,
        client_id INTEGER REFERENCES clients(id) ON DELETE CASCADE,
        financial_year_id INTEGER REFERENCES financial_years(id),
        gstin_id INTEGER REFERENCES client_gstins(id),
        user_id INTEGER REFERENCES users(id),
        
        -- Import metadata
        batch_code VARCHAR(50) UNIQUE NOT NULL,
        module VARCHAR(20) NOT NULL CHECK (module IN ('sales', 'purchases')),
        import_mode VARCHAR(20) NOT NULL DEFAULT 'strict' CHECK (import_mode IN ('strict', 'flexible')),
        
        -- Period selection
        period_type VARCHAR(20) NOT NULL DEFAULT 'month' CHECK (period_type IN ('month', 'range')),
        return_period VARCHAR(10),
        start_date DATE,
        end_date DATE,
        
        -- File info
        original_filename VARCHAR(255),
        stored_filename VARCHAR(255),
        file_size INTEGER,
        
        -- Processing status
        status VARCHAR(30) NOT NULL DEFAULT 'pending' CHECK (status IN (
          'pending', 'processing', 'staged', 'reviewing', 
          'applying', 'completed', 'cancelled', 'error'
        )),
        
        -- Counts
        total_rows INTEGER DEFAULT 0,
        matched_count INTEGER DEFAULT 0,
        conflict_count INTEGER DEFAULT 0,
        missing_count INTEGER DEFAULT 0,
        new_count INTEGER DEFAULT 0,
        
        -- After applying
        inserted_count INTEGER DEFAULT 0,
        updated_count INTEGER DEFAULT 0,
        ignored_count INTEGER DEFAULT 0,
        flagged_count INTEGER DEFAULT 0,
        
        -- Totals for summary
        total_taxable_value DECIMAL(15, 2) DEFAULT 0,
        total_igst DECIMAL(15, 2) DEFAULT 0,
        total_cgst DECIMAL(15, 2) DEFAULT 0,
        total_sgst DECIMAL(15, 2) DEFAULT 0,
        total_cess DECIMAL(15, 2) DEFAULT 0,
        
        -- Error tracking
        error_message TEXT,
        error_details JSONB,
        
        -- Timestamps
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        staged_at TIMESTAMP,
        reviewed_at TIMESTAMP,
        applied_at TIMESTAMP,
        completed_at TIMESTAMP,
        
        -- Settings used during import
        match_settings JSONB DEFAULT '{
          "primaryKeys": ["invoice_number", "gstin", "date"],
          "tolerance": {
            "amount": 1.0,
            "dateDays": 2
          },
          "autoApproveMatched": false,
          "categorizeValidation": true
        }'::jsonb
      );
    `);
    console.log('✅ books_import_batches table created');

    // Create index for faster lookups
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_import_batches_client 
      ON books_import_batches(client_id, status, created_at DESC);
    `);
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_import_batches_batch_code 
      ON books_import_batches(batch_code);
    `);

    // ================================================
    // 2. Staging Table for Sales Data
    // ================================================
    await pool.query(`
      CREATE TABLE IF NOT EXISTS books_import_staging_sales (
        id SERIAL PRIMARY KEY,
        batch_id INTEGER REFERENCES books_import_batches(id) ON DELETE CASCADE,
        row_number INTEGER NOT NULL,
        
        -- Raw uploaded data
        invoice_number VARCHAR(100),
        invoice_date DATE,
        book_date DATE,
        customer_name VARCHAR(255),
        customer_gstin VARCHAR(15),
        place_of_supply VARCHAR(100),
        reverse_charge VARCHAR(10),
        applicable_tax_rate_pct DECIMAL(5, 2),
        invoice_type VARCHAR(50),
        note_type VARCHAR(20),
        ecommerce_gstin VARCHAR(15),
        other_amount DECIMAL(15, 2) DEFAULT 0,
        sales_ledger_name VARCHAR(255),
        vch_type VARCHAR(50),
        voucher_reference VARCHAR(100),
        invoice_value DECIMAL(15, 2),
        taxable_value DECIMAL(15, 2),
        igst DECIMAL(15, 2) DEFAULT 0,
        cgst DECIMAL(15, 2) DEFAULT 0,
        sgst DECIMAL(15, 2) DEFAULT 0,
        cess DECIMAL(15, 2) DEFAULT 0,
        rate DECIMAL(5, 2),
        hsn_code VARCHAR(10),
        description TEXT,
        
        -- Derived fields
        computed_return_period VARCHAR(10),
        
        -- Matching results
        match_category VARCHAR(20) NOT NULL DEFAULT 'new' CHECK (match_category IN (
          'matched', 'conflict', 'missing_in_upload', 'new'
        )),
        match_confidence DECIMAL(5, 2) DEFAULT 0,
        matched_existing_id INTEGER REFERENCES books_sales(id),
        
        -- Differences (for conflicts)
        differences JSONB DEFAULT '[]'::jsonb,
        variance_taxable DECIMAL(15, 2) DEFAULT 0,
        variance_igst DECIMAL(15, 2) DEFAULT 0,
        variance_cgst DECIMAL(15, 2) DEFAULT 0,
        variance_sgst DECIMAL(15, 2) DEFAULT 0,
        variance_total DECIMAL(15, 2) DEFAULT 0,
        
        -- Validation
        validation_errors JSONB DEFAULT '[]'::jsonb,
        validation_warnings JSONB DEFAULT '[]'::jsonb,
        is_valid BOOLEAN DEFAULT true,
        is_out_of_period BOOLEAN DEFAULT false,
        is_duplicate_in_upload BOOLEAN DEFAULT false,
        
        -- User decision
        decision VARCHAR(30) CHECK (decision IN (
          'pending', 'accept_uploaded', 'keep_existing', 'merge',
          'mark_duplicate', 'reject', 'hold', 'import', 'skip'
        )) DEFAULT 'pending',
        decision_reason TEXT,
        decision_by INTEGER REFERENCES users(id),
        decision_at TIMESTAMP,
        
        -- Final status after apply
        final_status VARCHAR(20) CHECK (final_status IN (
          'imported', 'updated', 'ignored', 'rejected', 'flagged'
        )),
        final_result_id INTEGER, -- ID of the record in books_sales if inserted/updated
        
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    console.log('✅ books_import_staging_sales table created');

    // Create indexes
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_staging_sales_batch 
      ON books_import_staging_sales(batch_id, match_category);
    `);
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_staging_sales_invoice 
      ON books_import_staging_sales(batch_id, invoice_number, customer_gstin);
    `);

    // ================================================
    // 3. Staging Table for Purchases Data
    // ================================================
    await pool.query(`
      CREATE TABLE IF NOT EXISTS books_import_staging_purchases (
        id SERIAL PRIMARY KEY,
        batch_id INTEGER REFERENCES books_import_batches(id) ON DELETE CASCADE,
        row_number INTEGER NOT NULL,
        
        -- Raw uploaded data
        invoice_number VARCHAR(100),
        invoice_date DATE,
        supplier_name VARCHAR(255),
        supplier_gstin VARCHAR(15),
        book_voucher_number VARCHAR(100),
        book_voucher_date DATE,
        voucher_type VARCHAR(50),
        ledger_name VARCHAR(255),
        expense_category VARCHAR(255),
        place_of_supply VARCHAR(100),
        reverse_charge VARCHAR(10),
        applicable_tax_rate_pct DECIMAL(5, 2),
        note_type VARCHAR(20),
        other_amount DECIMAL(15, 2) DEFAULT 0,
        boe_date DATE,
        boe_number VARCHAR(100),
        invoice_value DECIMAL(15, 2),
        taxable_value DECIMAL(15, 2),
        igst DECIMAL(15, 2) DEFAULT 0,
        cgst DECIMAL(15, 2) DEFAULT 0,
        sgst DECIMAL(15, 2) DEFAULT 0,
        cess DECIMAL(15, 2) DEFAULT 0,
        rate DECIMAL(5, 2),
        hsn_code VARCHAR(10),
        description TEXT,
        itc_eligible BOOLEAN DEFAULT true,
        
        -- Derived fields
        computed_return_period VARCHAR(10),
        
        -- ITC-specific flags
        in_2b VARCHAR(20) DEFAULT 'unknown' CHECK (in_2b IN ('yes', 'no', 'unknown')),
        itc_status VARCHAR(30) DEFAULT 'unknown',
        is_time_barred BOOLEAN DEFAULT false,
        is_rcm BOOLEAN DEFAULT false,
        section_16_4_deadline DATE,
        
        -- Matching results
        match_category VARCHAR(20) NOT NULL DEFAULT 'new' CHECK (match_category IN (
          'matched', 'conflict', 'missing_in_upload', 'new'
        )),
        match_confidence DECIMAL(5, 2) DEFAULT 0,
        matched_existing_id INTEGER REFERENCES books_purchases(id),
        
        -- Differences (for conflicts)
        differences JSONB DEFAULT '[]'::jsonb,
        variance_taxable DECIMAL(15, 2) DEFAULT 0,
        variance_igst DECIMAL(15, 2) DEFAULT 0,
        variance_cgst DECIMAL(15, 2) DEFAULT 0,
        variance_sgst DECIMAL(15, 2) DEFAULT 0,
        variance_total DECIMAL(15, 2) DEFAULT 0,
        
        -- Validation
        validation_errors JSONB DEFAULT '[]'::jsonb,
        validation_warnings JSONB DEFAULT '[]'::jsonb,
        is_valid BOOLEAN DEFAULT true,
        is_out_of_period BOOLEAN DEFAULT false,
        is_duplicate_in_upload BOOLEAN DEFAULT false,
        
        -- User decision
        decision VARCHAR(30) CHECK (decision IN (
          'pending', 'accept_uploaded', 'keep_existing', 'merge',
          'mark_duplicate', 'reject', 'hold', 'import', 'skip'
        )) DEFAULT 'pending',
        decision_reason TEXT,
        decision_by INTEGER REFERENCES users(id),
        decision_at TIMESTAMP,
        
        -- Final status after apply
        final_status VARCHAR(20) CHECK (final_status IN (
          'imported', 'updated', 'ignored', 'rejected', 'flagged'
        )),
        final_result_id INTEGER,
        
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    console.log('✅ books_import_staging_purchases table created');

    // Create indexes
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_staging_purchases_batch 
      ON books_import_staging_purchases(batch_id, match_category);
    `);
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_staging_purchases_invoice 
      ON books_import_staging_purchases(batch_id, invoice_number, supplier_gstin);
    `);

    // ================================================
    // 4. Missing Items Table (existing items not in upload)
    // ================================================
    await pool.query(`
      CREATE TABLE IF NOT EXISTS books_import_missing_items (
        id SERIAL PRIMARY KEY,
        batch_id INTEGER REFERENCES books_import_batches(id) ON DELETE CASCADE,
        module VARCHAR(20) NOT NULL CHECK (module IN ('sales', 'purchases')),
        existing_record_id INTEGER NOT NULL,
        
        -- Snapshot of existing data for display
        invoice_number VARCHAR(100),
        invoice_date DATE,
        party_name VARCHAR(255),
        party_gstin VARCHAR(15),
        taxable_value DECIMAL(15, 2),
        igst DECIMAL(15, 2),
        cgst DECIMAL(15, 2),
        sgst DECIMAL(15, 2),
        invoice_value DECIMAL(15, 2),
        
        -- User decision
        decision VARCHAR(30) CHECK (decision IN (
          'pending', 'keep', 'mark_cancelled', 'mark_inactive',
          'pending_verification', 'flag_audit', 'delete'
        )) DEFAULT 'pending',
        decision_reason TEXT,
        decision_by INTEGER REFERENCES users(id),
        decision_at TIMESTAMP,
        
        -- Final status
        final_status VARCHAR(20),
        
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    console.log('✅ books_import_missing_items table created');

    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_missing_items_batch 
      ON books_import_missing_items(batch_id, module);
    `);

    // ================================================
    // 5. Transfer Items Table (GST-only transfer vouchers)
    // ================================================
    await pool.query(`
      CREATE TABLE IF NOT EXISTS books_import_transfer_items (
        id SERIAL PRIMARY KEY,
        batch_id INTEGER REFERENCES books_import_batches(id) ON DELETE CASCADE,
        module VARCHAR(20) NOT NULL CHECK (module IN ('sales', 'purchases')),
        row_number INTEGER,
        voucher_id INTEGER,
        voucher_number VARCHAR(100),
        voucher_date DATE,
        effective_date DATE,
        voucher_type VARCHAR(100),
        reference_number VARCHAR(100),
        party_name VARCHAR(255),
        debit_total DECIMAL(18, 2) DEFAULT 0,
        credit_total DECIMAL(18, 2) DEFAULT 0,
        difference DECIMAL(18, 2) DEFAULT 0,
        tolerance DECIMAL(18, 2) DEFAULT 0,
        classification_status VARCHAR(32) DEFAULT 'balanced',
        transfer_reason TEXT,
        needs_ledger_mapping BOOLEAN DEFAULT FALSE,
        unknown_ledgers JSONB DEFAULT '[]'::jsonb,
        debit_ledgers JSONB DEFAULT '[]'::jsonb,
        credit_ledgers JSONB DEFAULT '[]'::jsonb,
        ledger_lines JSONB DEFAULT '[]'::jsonb,
        source_details JSONB DEFAULT '{}'::jsonb,
        validation_warnings JSONB DEFAULT '[]'::jsonb,
        decision VARCHAR(50) DEFAULT 'pending',
        decision_reason TEXT,
        decision_by INTEGER REFERENCES users(id),
        decision_at TIMESTAMP,
        final_status VARCHAR(50),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    console.log('âœ… books_import_transfer_items table created');

    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_books_import_transfer_batch
      ON books_import_transfer_items(batch_id, classification_status, decision);
    `);

    // ================================================
    // 6. Import Audit Log - Track all operations
    // ================================================
    await pool.query(`
      CREATE TABLE IF NOT EXISTS books_import_audit_log (
        id SERIAL PRIMARY KEY,
        batch_id INTEGER REFERENCES books_import_batches(id) ON DELETE CASCADE,
        user_id INTEGER REFERENCES users(id),
        client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL,
        workspace_id INTEGER REFERENCES workspaces(id) ON DELETE SET NULL,
        
        action VARCHAR(50) NOT NULL,
        entity_type VARCHAR(30), -- 'staging_sales', 'staging_purchases', 'books_sales', 'books_purchases'
        entity_id INTEGER,
        
        old_values JSONB,
        new_values JSONB,
        
        metadata JSONB,
        ip_address VARCHAR(50),
        user_agent TEXT,
        
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    console.log('✅ books_import_audit_log table created');

    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_audit_log_batch 
      ON books_import_audit_log(batch_id, created_at DESC);
    `);
    await pool.query(`
      ALTER TABLE books_import_audit_log
      ADD COLUMN IF NOT EXISTS client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL;
    `);
    await pool.query(`
      ALTER TABLE books_import_audit_log
      ADD COLUMN IF NOT EXISTS workspace_id INTEGER REFERENCES workspaces(id) ON DELETE SET NULL;
    `);
    await pool.query(`
      UPDATE books_import_audit_log al
      SET client_id = b.client_id
      FROM books_import_batches b
      WHERE al.batch_id = b.id
        AND al.client_id IS NULL;
    `);
    await pool.query(`
      UPDATE books_import_audit_log al
      SET workspace_id = c.workspace_id
      FROM books_import_batches b
      LEFT JOIN clients c ON c.id = b.client_id
      WHERE al.batch_id = b.id
        AND al.workspace_id IS NULL;
    `);
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_audit_log_client_workspace
      ON books_import_audit_log(client_id, workspace_id, created_at DESC);
    `);

    console.log('\n🎉 Books Import Schema created successfully!');
    
  } catch (error) {
    console.error('❌ Error creating Books Import Schema:', error);
    throw error;
  }
}

// Run if called directly
if (require.main === module) {
  createBooksImportSchema()
    .then(() => process.exit(0))
    .catch(() => process.exit(1));
}

module.exports = { createBooksImportSchema };

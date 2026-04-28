/**
 * Migration: Add persistent fingerprints to tagging tables
 * 
 * This allows tags to be restored when data is deleted and re-uploaded
 * by matching on invoice fingerprints rather than database IDs.
 * 
 * Fingerprint = MD5(invoice_number + gstin + invoice_date + taxable_value)
 */

const pool = require('../config/database');

async function addTagFingerprints() {
  console.log('Adding persistent fingerprints to tagging tables...\n');

  try {
    // Enable pgcrypto for MD5 function
    await pool.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');
    console.log('✓ pgcrypto extension enabled');

    // 1. Add fingerprint columns to gstr1_books_tags
    console.log('\nUpdating gstr1_books_tags...');
    await pool.query(`
      ALTER TABLE gstr1_books_tags 
        ADD COLUMN IF NOT EXISTS gstr1_fingerprint VARCHAR(64),
        ADD COLUMN IF NOT EXISTS books_fingerprint VARCHAR(64);
      
      CREATE INDEX IF NOT EXISTS idx_gstr1_books_gstr1_fp ON gstr1_books_tags(client_id, gstr1_fingerprint);
      CREATE INDEX IF NOT EXISTS idx_gstr1_books_books_fp ON gstr1_books_tags(client_id, books_fingerprint);
    `);
    console.log('✓ gstr1_books_tags columns added');

    // 2. Add fingerprint columns to gstr2b_purchases_tags
    console.log('\nUpdating gstr2b_purchases_tags...');
    await pool.query(`
      ALTER TABLE gstr2b_purchases_tags 
        ADD COLUMN IF NOT EXISTS gstr2b_fingerprint VARCHAR(64),
        ADD COLUMN IF NOT EXISTS books_fingerprint VARCHAR(64);
      
      CREATE INDEX IF NOT EXISTS idx_gstr2b_purchases_gstr2b_fp ON gstr2b_purchases_tags(client_id, gstr2b_fingerprint);
      CREATE INDEX IF NOT EXISTS idx_gstr2b_purchases_books_fp ON gstr2b_purchases_tags(client_id, books_fingerprint);
    `);
    console.log('✓ gstr2b_purchases_tags columns added');

    // 2b. Add fingerprint columns to einvoice_books_tags
    console.log('\nUpdating einvoice_books_tags...');
    await pool.query(`
      ALTER TABLE einvoice_books_tags 
        ADD COLUMN IF NOT EXISTS einvoice_fingerprint VARCHAR(64),
        ADD COLUMN IF NOT EXISTS books_fingerprint VARCHAR(64);

      CREATE INDEX IF NOT EXISTS idx_einvoice_books_einvoice_fp ON einvoice_books_tags(client_id, einvoice_fingerprint);
      CREATE INDEX IF NOT EXISTS idx_einvoice_books_books_fp ON einvoice_books_tags(client_id, books_fingerprint);
    `);
    console.log('✓ einvoice_books_tags columns added');

    // 3. Add fingerprint column to data tables for quick matching
    console.log('\nAdding fingerprint columns to data tables...');
    await pool.query(`
      ALTER TABLE gstr1_data 
        ADD COLUMN IF NOT EXISTS fingerprint VARCHAR(64);
      
      ALTER TABLE books_sales 
        ADD COLUMN IF NOT EXISTS fingerprint VARCHAR(64);
      
      ALTER TABLE gstr2b_data 
        ADD COLUMN IF NOT EXISTS fingerprint VARCHAR(64);

      ALTER TABLE e_invoice_data
        ADD COLUMN IF NOT EXISTS fingerprint VARCHAR(64);
      
      ALTER TABLE books_purchases 
        ADD COLUMN IF NOT EXISTS fingerprint VARCHAR(64);
      
      CREATE INDEX IF NOT EXISTS idx_gstr1_data_fingerprint ON gstr1_data(client_id, fingerprint);
      CREATE INDEX IF NOT EXISTS idx_books_sales_fingerprint ON books_sales(client_id, fingerprint);
      CREATE INDEX IF NOT EXISTS idx_gstr2b_data_fingerprint ON gstr2b_data(client_id, fingerprint);
      CREATE INDEX IF NOT EXISTS idx_einvoice_data_fingerprint ON e_invoice_data(client_id, fingerprint);
      CREATE INDEX IF NOT EXISTS idx_books_purchases_fingerprint ON books_purchases(client_id, fingerprint);
    `);
    console.log('✓ Data table fingerprint columns added');

    // 4. Backfill fingerprints for existing GSTR-1 data
    console.log('\nBackfilling GSTR-1 fingerprints...');
    await pool.query(`
      UPDATE gstr1_data 
      SET fingerprint = encode(
        digest(
          COALESCE(UPPER(TRIM(invoice_number)), '') || '|' ||
          COALESCE(UPPER(TRIM(receiver_gstin)), UPPER(TRIM(party_gstin)), '') || '|' ||
          COALESCE(invoice_date::text, '') || '|' ||
          COALESCE(ROUND(taxable_value::numeric, 2)::text, '0'),
          'md5'
        ),
        'hex'
      )
      WHERE fingerprint IS NULL
    `);
    console.log('✓ GSTR-1 fingerprints backfilled');

    // 5. Backfill fingerprints for existing Books Sales data
    console.log('\nBackfilling Books Sales fingerprints...');
    await pool.query(`
      UPDATE books_sales 
      SET fingerprint = encode(
        digest(
          COALESCE(UPPER(TRIM(invoice_number)), '') || '|' ||
          COALESCE(UPPER(TRIM(customer_gstin)), '') || '|' ||
          COALESCE(invoice_date::text, '') || '|' ||
          COALESCE(ROUND(taxable_value::numeric, 2)::text, '0'),
          'md5'
        ),
        'hex'
      )
      WHERE fingerprint IS NULL
    `);
    console.log('✓ Books Sales fingerprints backfilled');

    // 6. Backfill fingerprints for existing GSTR-2B data
    console.log('\nBackfilling GSTR-2B fingerprints...');
    await pool.query(`
      UPDATE gstr2b_data 
      SET fingerprint = encode(
        digest(
          COALESCE(UPPER(TRIM(invoice_number)), '') || '|' ||
          COALESCE(UPPER(TRIM(supplier_gstin)), '') || '|' ||
          COALESCE(invoice_date::text, '') || '|' ||
          COALESCE(ROUND(taxable_value::numeric, 2)::text, '0'),
          'md5'
        ),
        'hex'
      )
      WHERE fingerprint IS NULL
    `);
    console.log('✓ GSTR-2B fingerprints backfilled');

    // 7. Backfill fingerprints for existing Books Purchases data
    console.log('\nBackfilling Books Purchases fingerprints...');
    await pool.query(`
      UPDATE books_purchases 
      SET fingerprint = encode(
        digest(
          COALESCE(UPPER(TRIM(invoice_number)), '') || '|' ||
          COALESCE(UPPER(TRIM(supplier_gstin)), '') || '|' ||
          COALESCE(invoice_date::text, '') || '|' ||
          COALESCE(ROUND(taxable_value::numeric, 2)::text, '0'),
          'md5'
        ),
        'hex'
      )
      WHERE fingerprint IS NULL
    `);
    console.log('✓ Books Purchases fingerprints backfilled');

    // 7b. Backfill fingerprints for existing E-Invoice data
    console.log('\nBackfilling E-Invoice fingerprints...');
    await pool.query(`
      UPDATE e_invoice_data
      SET fingerprint = encode(
        digest(
          COALESCE(UPPER(TRIM(invoice_number)), '') || '|' ||
          COALESCE(UPPER(TRIM(receiver_gstin)), '') || '|' ||
          COALESCE(invoice_date::text, '') || '|' ||
          COALESCE(ROUND(taxable_value::numeric, 2)::text, '0'),
          'md5'
        ),
        'hex'
      )
      WHERE fingerprint IS NULL
    `);
    console.log('✓ E-Invoice fingerprints backfilled');

    // 8. Update existing tags with fingerprints
    console.log('\nBackfilling tag fingerprints from existing data...');
    await pool.query(`
      UPDATE gstr1_books_tags t
      SET 
        gstr1_fingerprint = g.fingerprint,
        books_fingerprint = b.fingerprint
      FROM gstr1_data g, books_sales b
      WHERE t.gstr1_id = g.id AND t.books_sales_id = b.id
      AND (t.gstr1_fingerprint IS NULL OR t.books_fingerprint IS NULL)
    `);

    await pool.query(`
      UPDATE gstr2b_purchases_tags t
      SET 
        gstr2b_fingerprint = g.fingerprint,
        books_fingerprint = b.fingerprint
      FROM gstr2b_data g, books_purchases b
      WHERE t.gstr2b_id = g.id AND t.books_purchases_id = b.id
      AND (t.gstr2b_fingerprint IS NULL OR t.books_fingerprint IS NULL)
    `);

    await pool.query(`
      UPDATE einvoice_books_tags t
      SET 
        einvoice_fingerprint = e.fingerprint,
        books_fingerprint = b.fingerprint
      FROM e_invoice_data e, books_sales b
      WHERE t.einvoice_id = e.id AND t.books_sales_id = b.id
      AND (t.einvoice_fingerprint IS NULL OR t.books_fingerprint IS NULL)
    `);
    console.log('✓ Existing tag fingerprints backfilled');

    console.log('\n✅ Fingerprint migration completed successfully!');
    console.log('\nTags will now persist even when data is deleted and re-uploaded.');
    process.exit(0);
  } catch (error) {
    console.error('Migration error:', error.message);
    process.exit(1);
  }
}

addTagFingerprints();

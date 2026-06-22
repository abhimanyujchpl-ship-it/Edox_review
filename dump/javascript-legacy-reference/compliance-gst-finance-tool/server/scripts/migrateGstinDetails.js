const pool = require('../config/database');

async function migrateGstinDetails() {
  console.log('🚀 Adding detailed GSTIN fields...');

  try {
    // Add new columns to client_gstins
    const columns = [
      { name: 'legal_name', type: 'VARCHAR(255)' },
      { name: 'address_line1', type: 'TEXT' },
      { name: 'address_line2', type: 'TEXT' },
      { name: 'city', type: 'VARCHAR(100)' },
      { name: 'district', type: 'VARCHAR(100)' },
      { name: 'pincode', type: 'VARCHAR(6)' },
      { name: 'registration_type', type: "VARCHAR(50) DEFAULT 'Regular'" },
      { name: 'registration_date', type: 'DATE' },
      { name: 'gstin_status', type: "VARCHAR(30) DEFAULT 'Active'" },
      { name: 'last_filing_date', type: 'DATE' },
    ];

    for (const col of columns) {
      try {
        await pool.query(`ALTER TABLE client_gstins ADD COLUMN IF NOT EXISTS ${col.name} ${col.type}`);
        console.log(`  ✅ Added column: ${col.name}`);
      } catch (e) {
        if (e.code === '42701') {
          console.log(`  ⏭️  Column ${col.name} already exists`);
        } else {
          throw e;
        }
      }
    }

    console.log('\n🎉 GSTIN detail columns added successfully!');
    process.exit(0);
  } catch (error) {
    console.error('❌ Migration failed:', error);
    process.exit(1);
  }
}

migrateGstinDetails();

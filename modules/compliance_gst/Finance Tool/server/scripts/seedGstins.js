const pool = require('../config/database');

async function seedGstins() {
  console.log('🚀 Seeding sample GSTINs for each client...');

  try {
    // Get all clients
    const clientsResult = await pool.query(`SELECT id, name, gstin FROM clients ORDER BY id`);
    const clients = clientsResult.rows;

    if (clients.length === 0) {
      console.log('No clients found. Add clients first.');
      process.exit(0);
    }

    // Sample GSTINs grouped by client index (rotate across states)
    const sampleGstins = [
      // Set 1 - Maharashtra, Karnataka, Delhi
      [
        { gstin: '27AABCU9603R1ZM', trade_name: 'Main Office', legal_name: 'ABC Enterprises Pvt Ltd', state: 'Maharashtra', state_code: '27', address_line1: '301, Trade Centre, Bandra Kurla Complex', address_line2: 'Bandra East', city: 'Mumbai', district: 'Mumbai Suburban', pincode: '400051', registration_type: 'Regular', registration_date: '2018-07-01', gstin_status: 'Active', is_primary: true },
        { gstin: '29AABCU9603R1ZI', trade_name: 'South Branch', legal_name: 'ABC Enterprises Pvt Ltd', state: 'Karnataka', state_code: '29', address_line1: '45, MG Road, Brigade Gateway', address_line2: 'Malleshwaram', city: 'Bangalore', district: 'Bangalore Urban', pincode: '560001', registration_type: 'Regular', registration_date: '2019-04-15', gstin_status: 'Active', is_primary: false },
        { gstin: '07AABCU9603R1ZW', trade_name: 'North Office', legal_name: 'ABC Enterprises Pvt Ltd', state: 'Delhi', state_code: '07', address_line1: '12, Connaught Place', address_line2: 'Block A', city: 'New Delhi', district: 'New Delhi', pincode: '110001', registration_type: 'Regular', registration_date: '2020-01-10', gstin_status: 'Active', is_primary: false },
      ],
      // Set 2 - Gujarat, Tamil Nadu, Telangana
      [
        { gstin: '24AADCB2230M1ZT', trade_name: 'Head Office', legal_name: 'XYZ Trading Co.', state: 'Gujarat', state_code: '24', address_line1: '789, SG Highway, Bodakdev', address_line2: 'Near Iskon Temple', city: 'Ahmedabad', district: 'Ahmedabad', pincode: '380054', registration_type: 'Regular', registration_date: '2017-07-01', gstin_status: 'Active', is_primary: true },
        { gstin: '33AADCB2230M1ZF', trade_name: 'Chennai Branch', legal_name: 'XYZ Trading Co.', state: 'Tamil Nadu', state_code: '33', address_line1: '22, Anna Salai, Nungambakkam', address_line2: 'Opposite LIC Building', city: 'Chennai', district: 'Chennai', pincode: '600002', registration_type: 'Regular', registration_date: '2019-08-20', gstin_status: 'Active', is_primary: false },
        { gstin: '36AADCB2230M1ZZ', trade_name: 'Hyderabad Depot', legal_name: 'XYZ Trading Co.', state: 'Telangana', state_code: '36', address_line1: '101, HITEC City, Madhapur', address_line2: 'Phase II', city: 'Hyderabad', district: 'Rangareddy', pincode: '500081', registration_type: 'Regular', registration_date: '2021-03-01', gstin_status: 'Active', is_primary: false },
      ],
      // Set 3 - UP, Rajasthan, West Bengal
      [
        { gstin: '09AAECM4368G1ZV', trade_name: 'Corporate Office', legal_name: 'PQR Industries Ltd', state: 'Uttar Pradesh', state_code: '09', address_line1: '56, Vibhuti Khand, Gomti Nagar', address_line2: '', city: 'Lucknow', district: 'Lucknow', pincode: '226010', registration_type: 'Regular', registration_date: '2018-01-15', gstin_status: 'Active', is_primary: true },
        { gstin: '08AAECM4368G1ZX', trade_name: 'Jaipur Factory', legal_name: 'PQR Industries Ltd', state: 'Rajasthan', state_code: '08', address_line1: '123, RIICO Industrial Area', address_line2: 'Sitapura', city: 'Jaipur', district: 'Jaipur', pincode: '302022', registration_type: 'Regular', registration_date: '2019-06-01', gstin_status: 'Active', is_primary: false },
        { gstin: '19AAECM4368G1ZB', trade_name: 'Kolkata Warehouse', legal_name: 'PQR Industries Ltd', state: 'West Bengal', state_code: '19', address_line1: '77, Park Street, Park Mansions', address_line2: 'Kolkata Central', city: 'Kolkata', district: 'Kolkata', pincode: '700016', registration_type: 'Regular', registration_date: '2020-11-25', gstin_status: 'Active', is_primary: false },
      ],
    ];

    for (let i = 0; i < clients.length; i++) {
      const client = clients[i];
      const gstinSet = sampleGstins[i % sampleGstins.length];

      console.log(`\n📦 Client: ${client.name} (ID: ${client.id})`);

      for (const g of gstinSet) {
        // Check if already exists
        const existing = await pool.query(
          `SELECT id FROM client_gstins WHERE client_id = $1 AND gstin = $2`,
          [client.id, g.gstin]
        );

        if (existing.rows.length > 0) {
          // Update existing record with new details
          await pool.query(
            `UPDATE client_gstins SET 
               trade_name = $1, legal_name = $2, state = $3, state_code = $4,
               address_line1 = $5, address_line2 = $6, city = $7, district = $8,
               pincode = $9, registration_type = $10, registration_date = $11,
               gstin_status = $12, is_primary = $13, updated_at = CURRENT_TIMESTAMP
             WHERE client_id = $14 AND gstin = $15`,
            [g.trade_name, g.legal_name, g.state, g.state_code,
             g.address_line1, g.address_line2, g.city, g.district,
             g.pincode, g.registration_type, g.registration_date,
             g.gstin_status, g.is_primary, client.id, g.gstin]
          );
          console.log(`  ⏭️  Updated existing: ${g.gstin} (${g.trade_name})`);
        } else {
          // If marking as primary, unset others
          if (g.is_primary) {
            await pool.query(`UPDATE client_gstins SET is_primary = false WHERE client_id = $1`, [client.id]);
          }

          await pool.query(
            `INSERT INTO client_gstins (
               client_id, gstin, trade_name, legal_name, state, state_code,
               address_line1, address_line2, city, district, pincode,
               registration_type, registration_date, gstin_status, is_primary
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
            [client.id, g.gstin, g.trade_name, g.legal_name, g.state, g.state_code,
             g.address_line1, g.address_line2, g.city, g.district, g.pincode,
             g.registration_type, g.registration_date, g.gstin_status, g.is_primary]
          );
          console.log(`  ✅ Added: ${g.gstin} (${g.trade_name}) - ${g.state}`);
        }

        // Update client primary GSTIN if this is primary
        if (g.is_primary) {
          await pool.query(
            `UPDATE clients SET gstin = $1, trade_name = $2, state = $3, state_code = $4 WHERE id = $5`,
            [g.gstin, g.trade_name, g.state, g.state_code, client.id]
          );
        }
      }
    }

    console.log('\n🎉 Sample GSTINs seeded successfully!');
    process.exit(0);
  } catch (error) {
    console.error('❌ Seeding failed:', error);
    process.exit(1);
  }
}

seedGstins();

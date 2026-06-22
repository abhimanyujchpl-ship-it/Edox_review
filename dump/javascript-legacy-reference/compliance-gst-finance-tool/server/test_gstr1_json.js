const fs = require('fs');
const path = require('path');
const pool = require('./config/database');

async function testGSTR1JsonImport() {
  console.log('🧪 Testing GSTR-1 JSON Import...\n');
  
  try {
    // Read the JSON file
    const jsonPath = path.join(__dirname, '../sample_gstr1.json');
    
    // If the file doesn't exist in the expected location, check if it's provided as argument
    let jsonFilePath = jsonPath;
    if (process.argv[2]) {
      jsonFilePath = process.argv[2];
    }
    
    // Use hardcoded sample data for testing
    const sampleJson = {
      "gstin": "29AAJCB6740L1Z6",
      "fp": "042025",
      "filing_typ": "M",
      "b2b": [
        {
          "ctin": "29AAKCD2336B1ZW",
          "inv": [{
            "val": 49947,
            "itms": [{ "num": 1, "itm_det": { "csamt": 0, "samt": 3809.52, "rt": 18, "txval": 42328, "camt": 3809.52, "iamt": 0 }}],
            "inv_typ": "R",
            "pos": "29",
            "idt": "24-04-2025",
            "rchrg": "N",
            "inum": "BCCPL/013/25-26"
          }]
        },
        {
          "ctin": "29AALCB1787F1ZC",
          "inv": [
            {
              "val": 506329,
              "itms": [{ "num": 1, "itm_det": { "csamt": 0, "samt": 12055.46, "rt": 5, "txval": 482218.23, "camt": 12055.46, "iamt": 0 }}],
              "inv_typ": "R",
              "pos": "29",
              "idt": "03-04-2025",
              "rchrg": "N",
              "inum": "BCCPL/002/25-26"
            },
            {
              "val": 1113110,
              "itms": [{ "num": 1, "itm_det": { "csamt": 0, "samt": 26502.61, "rt": 5, "txval": 1060104.34, "camt": 26502.61, "iamt": 0 }}],
              "inv_typ": "R",
              "pos": "29",
              "idt": "29-04-2025",
              "rchrg": "N",
              "inum": "BCCPL/017/25-26"
            }
          ]
        }
      ],
      "b2cs": [{
        "csamt": 0,
        "samt": 154.75,
        "rt": 5,
        "pos": "29",
        "txval": 6190,
        "typ": "OE",
        "camt": 154.75,
        "iamt": 0,
        "sply_ty": "INTRA"
      }]
    };

    console.log('📋 Sample JSON Structure:');
    console.log(`   GSTIN: ${sampleJson.gstin}`);
    console.log(`   Filing Period: ${sampleJson.fp}`);
    console.log(`   B2B Parties: ${sampleJson.b2b.length}`);
    console.log(`   B2CS Records: ${sampleJson.b2cs.length}`);
    
    // Get or create a test user
    let user = await pool.query("SELECT * FROM users WHERE email = 'test@example.com'");
    if (user.rows.length === 0) {
      console.log('\n👤 Creating test user...');
      await pool.query(
        "INSERT INTO users (email, password, name) VALUES ('test@example.com', '$2b$10$test', 'Test User')"
      );
      user = await pool.query("SELECT * FROM users WHERE email = 'test@example.com'");
    }
    const userId = user.rows[0].id;
    console.log(`   User ID: ${userId}`);
    
    // Get or create a workspace
    let workspace = await pool.query("SELECT * FROM workspaces WHERE owner_id = $1 LIMIT 1", [userId]);
    if (workspace.rows.length === 0) {
      console.log('\n🏢 Creating workspace...');
      workspace = await pool.query(
        "INSERT INTO workspaces (name, owner_id) VALUES ('Test Workspace', $1) RETURNING *",
        [userId]
      );
      await pool.query(
        "INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'owner')",
        [workspace.rows[0].id, userId]
      );
    }
    const workspaceId = workspace.rows[0].id;
    console.log(`   Workspace ID: ${workspaceId}`);
    
    // Create a client with the GSTIN from JSON
    const gstin = sampleJson.gstin;
    let client = await pool.query("SELECT * FROM clients WHERE gstin = $1", [gstin]);
    if (client.rows.length === 0) {
      console.log(`\n🏭 Creating client with GSTIN: ${gstin}...`);
      client = await pool.query(
        `INSERT INTO clients (workspace_id, name, gstin, state_code, is_active) 
         VALUES ($1, $2, $3, $4, true) RETURNING *`,
        [workspaceId, 'BCCPL Test Company', gstin, '29']
      );
    }
    const clientId = client.rows[0].id;
    console.log(`   Client ID: ${clientId}`);
    console.log(`   Client Name: ${client.rows[0].name}`);
    console.log(`   Client GSTIN: ${client.rows[0].gstin}`);
    
    // Get or create financial year 2025-26
    let fy = await pool.query("SELECT * FROM financial_years WHERE client_id = $1 AND year_start = '2025-04-01'", [clientId]);
    if (fy.rows.length === 0) {
      console.log('\n📅 Creating FY 2025-26...');
      fy = await pool.query(
        `INSERT INTO financial_years (client_id, year_start, year_end, name, is_active) 
         VALUES ($1, '2025-04-01', '2026-03-31', 'FY 2025-26', true) RETURNING *`,
        [clientId]
      );
    }
    const fyId = fy.rows[0].id;
    console.log(`   Financial Year ID: ${fyId}`);
    
    // Clear existing GSTR-1 data for this period
    const returnPeriod = sampleJson.fp; // 042025
    console.log(`\n🗑️  Clearing existing data for period ${returnPeriod}...`);
    await pool.query(
      "DELETE FROM gstr1_data WHERE client_id = $1 AND return_period = $2",
      [clientId, returnPeriod]
    );
    
    // Parse and import the JSON data
    console.log('\n📥 Parsing and importing GSTR-1 JSON...');
    
    // State code mapping
    const stateCodeToName = {
      '29': 'Karnataka',
      '27': 'Maharashtra',
      '33': 'Tamil Nadu',
    };
    
    // Parse GST date
    const parseGSTDate = (dateStr) => {
      if (!dateStr) return null;
      const parts = dateStr.split('-');
      if (parts.length === 3) {
        return `${parts[2]}-${parts[1]}-${parts[0]}`;
      }
      return dateStr;
    };
    
    let importedCount = 0;
    
    // Process B2B
    for (const party of sampleJson.b2b) {
      const receiverGstin = party.ctin;
      for (const inv of party.inv) {
        let totalTaxable = 0, totalIgst = 0, totalCgst = 0, totalSgst = 0, rate = 0;
        
        for (const item of inv.itms || []) {
          const det = item.itm_det || {};
          totalTaxable += parseFloat(det.txval || 0);
          totalIgst += parseFloat(det.iamt || 0);
          totalCgst += parseFloat(det.camt || 0);
          totalSgst += parseFloat(det.samt || 0);
          rate = parseFloat(det.rt || 0);
        }
        
        await pool.query(
          `INSERT INTO gstr1_data (
            client_id, financial_year_id, return_period, invoice_type,
            receiver_gstin, invoice_number, invoice_date, invoice_value,
            place_of_supply, reverse_charge, taxable_value, igst, cgst, sgst, rate, raw_data
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
          [
            clientId, fyId, returnPeriod, 'B2B',
            receiverGstin, inv.inum, parseGSTDate(inv.idt), inv.val,
            stateCodeToName[inv.pos] || inv.pos, inv.rchrg, totalTaxable,
            totalIgst, totalCgst, totalSgst, rate, JSON.stringify(inv)
          ]
        );
        importedCount++;
        console.log(`   ✅ B2B Invoice: ${inv.inum} | GSTIN: ${receiverGstin} | ₹${totalTaxable.toFixed(2)}`);
      }
    }
    
    // Process B2CS
    for (const item of sampleJson.b2cs || []) {
      await pool.query(
        `INSERT INTO gstr1_data (
          client_id, financial_year_id, return_period, invoice_type,
          receiver_name, place_of_supply, taxable_value, igst, cgst, sgst, rate, raw_data
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          clientId, fyId, returnPeriod, 'B2CS',
          'B2C Consumers', stateCodeToName[item.pos] || item.pos,
          item.txval, item.iamt, item.camt, item.samt, item.rt, JSON.stringify(item)
        ]
      );
      importedCount++;
      console.log(`   ✅ B2CS: POS: ${item.pos} | Rate: ${item.rt}% | ₹${item.txval}`);
    }
    
    console.log(`\n✨ Import Complete!`);
    console.log(`   Total Records Imported: ${importedCount}`);
    
    // Verify the import
    const verification = await pool.query(
      `SELECT invoice_type, COUNT(*) as count, SUM(taxable_value) as total_taxable
       FROM gstr1_data WHERE client_id = $1 AND return_period = $2
       GROUP BY invoice_type`,
      [clientId, returnPeriod]
    );
    
    console.log('\n📊 Verification:');
    for (const row of verification.rows) {
      console.log(`   ${row.invoice_type}: ${row.count} records | ₹${parseFloat(row.total_taxable).toFixed(2)}`);
    }
    
    console.log('\n✅ Test completed successfully!');
    console.log('\n📌 You can now:');
    console.log('   1. Open http://localhost:5574/');
    console.log('   2. Login with any account');
    console.log('   3. Select "BCCPL Test Company" client');
    console.log('   4. Go to GSTR-1 Import');
    console.log('   5. Select FY 2025-26 and period April 2025');
    console.log('   6. The imported data should be visible!');
    
  } catch (error) {
    console.error('❌ Error:', error);
  } finally {
    await pool.end();
  }
}

testGSTR1JsonImport();

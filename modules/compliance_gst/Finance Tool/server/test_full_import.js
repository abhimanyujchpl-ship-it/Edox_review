const fs = require('fs');
const path = require('path');
const pool = require('./config/database');

// Simulate the API import flow
async function testFullAPIImport() {
  console.log('🧪 Testing Full GSTR-1 JSON Import via API simulation...\n');
  
  try {
    // Read the actual JSON file
    const jsonPath = path.join(__dirname, 'uploads/sample_gstr1.json');
    const jsonContent = fs.readFileSync(jsonPath, 'utf8');
    const jsonData = JSON.parse(jsonContent);
    
    console.log('📋 JSON File Details:');
    console.log(`   GSTIN: ${jsonData.gstin}`);
    console.log(`   Filing Period: ${jsonData.fp}`);
    console.log(`   Filing Date: ${jsonData.fil_dt}`);
    
    // Count records
    let b2bCount = 0;
    if (jsonData.b2b) {
      jsonData.b2b.forEach(party => {
        b2bCount += (party.inv || []).length;
      });
    }
    console.log(`   B2B Invoices: ${b2bCount}`);
    console.log(`   B2CS Records: ${(jsonData.b2cs || []).length}`);
    console.log(`   HSN Summary Items: ${(jsonData.hsn?.data || []).length}`);
    
    // Get the client
    const client = await pool.query("SELECT * FROM clients WHERE gstin = $1", [jsonData.gstin]);
    if (client.rows.length === 0) {
      console.log('\n❌ Client not found. Run test_gstr1_json.js first.');
      return;
    }
    
    const clientId = client.rows[0].id;
    console.log(`\n   Client ID: ${clientId}`);
    
    // Get financial year
    const fy = await pool.query("SELECT * FROM financial_years WHERE client_id = $1 AND year_start = '2025-04-01'", [clientId]);
    if (fy.rows.length === 0) {
      console.log('\n❌ Financial year not found. Run test_gstr1_json.js first.');
      return;
    }
    const fyId = fy.rows[0].id;
    console.log(`   Financial Year ID: ${fyId}`);
    
    // Clear existing data
    const returnPeriod = jsonData.fp;
    console.log(`\n🗑️  Clearing existing data for period ${returnPeriod}...`);
    await pool.query("DELETE FROM gstr1_data WHERE client_id = $1 AND return_period = $2", [clientId, returnPeriod]);
    
    // Parse and import using the same logic as the API
    console.log('\n📥 Importing full JSON file...');
    
    const stateCodeToName = {
      '29': 'Karnataka', '27': 'Maharashtra', '33': 'Tamil Nadu', '32': 'Kerala',
      '36': 'Telangana', '07': 'Delhi', '09': 'Uttar Pradesh'
    };
    
    const parseGSTDate = (dateStr) => {
      if (!dateStr) return null;
      const parts = dateStr.split('-');
      if (parts.length === 3) {
        return `${parts[2]}-${parts[1]}-${parts[0]}`;
      }
      return dateStr;
    };
    
    let importedCount = 0;
    let errors = [];
    
    // Process B2B
    if (jsonData.b2b && Array.isArray(jsonData.b2b)) {
      for (const party of jsonData.b2b) {
        const receiverGstin = party.ctin || '';
        
        for (const inv of (party.inv || [])) {
          let totalTaxable = 0, totalIgst = 0, totalCgst = 0, totalSgst = 0, totalCess = 0, rate = 0;
          
          for (const item of (inv.itms || [])) {
            const det = item.itm_det || {};
            totalTaxable += parseFloat(det.txval || 0);
            totalIgst += parseFloat(det.iamt || 0);
            totalCgst += parseFloat(det.camt || 0);
            totalSgst += parseFloat(det.samt || 0);
            totalCess += parseFloat(det.csamt || 0);
            rate = parseFloat(det.rt || 0);
          }
          
          try {
            await pool.query(
              `INSERT INTO gstr1_data (
                client_id, financial_year_id, return_period, invoice_type,
                receiver_gstin, invoice_number, invoice_date, invoice_value,
                place_of_supply, reverse_charge, taxable_value, igst, cgst, sgst, cess, rate, raw_data
              ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)`,
              [
                clientId, fyId, returnPeriod, 'B2B',
                receiverGstin, inv.inum, parseGSTDate(inv.idt), inv.val,
                stateCodeToName[inv.pos] || inv.pos, inv.rchrg, totalTaxable,
                totalIgst, totalCgst, totalSgst, totalCess, rate, JSON.stringify(inv)
              ]
            );
            importedCount++;
          } catch (err) {
            errors.push({ invoice: inv.inum, error: err.message });
          }
        }
      }
    }
    
    // Process B2CS
    if (jsonData.b2cs && Array.isArray(jsonData.b2cs)) {
      for (const item of jsonData.b2cs) {
        try {
          await pool.query(
            `INSERT INTO gstr1_data (
              client_id, financial_year_id, return_period, invoice_type,
              receiver_name, place_of_supply, taxable_value, igst, cgst, sgst, cess, rate, raw_data
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
            [
              clientId, fyId, returnPeriod, 'B2CS',
              'B2C Consumers', stateCodeToName[item.pos] || item.pos,
              item.txval, item.iamt, item.camt, item.samt, item.csamt, item.rt, JSON.stringify(item)
            ]
          );
          importedCount++;
        } catch (err) {
          errors.push({ type: 'B2CS', error: err.message });
        }
      }
    }
    
    console.log(`\n✨ Import Complete!`);
    console.log(`   Total Records Imported: ${importedCount}`);
    console.log(`   Errors: ${errors.length}`);
    
    if (errors.length > 0) {
      console.log('\n⚠️ Errors:');
      errors.slice(0, 5).forEach(e => console.log(`   - ${e.invoice || e.type}: ${e.error}`));
    }
    
    // Verify
    const verification = await pool.query(
      `SELECT invoice_type, COUNT(*) as count, 
              SUM(taxable_value) as total_taxable,
              SUM(cgst) as total_cgst,
              SUM(sgst) as total_sgst
       FROM gstr1_data WHERE client_id = $1 AND return_period = $2
       GROUP BY invoice_type`,
      [clientId, returnPeriod]
    );
    
    console.log('\n📊 Import Summary:');
    console.log('─'.repeat(70));
    console.log(`${'Type'.padEnd(10)} | ${'Count'.padEnd(8)} | ${'Taxable Value'.padEnd(18)} | ${'CGST'.padEnd(15)} | ${'SGST'.padEnd(15)}`);
    console.log('─'.repeat(70));
    
    let grandTaxable = 0, grandCgst = 0, grandSgst = 0;
    for (const row of verification.rows) {
      const taxable = parseFloat(row.total_taxable || 0);
      const cgst = parseFloat(row.total_cgst || 0);
      const sgst = parseFloat(row.total_sgst || 0);
      grandTaxable += taxable;
      grandCgst += cgst;
      grandSgst += sgst;
      
      console.log(`${row.invoice_type.padEnd(10)} | ${row.count.toString().padEnd(8)} | ₹${taxable.toFixed(2).padStart(15)} | ₹${cgst.toFixed(2).padStart(12)} | ₹${sgst.toFixed(2).padStart(12)}`);
    }
    console.log('─'.repeat(70));
    console.log(`${'TOTAL'.padEnd(10)} | ${importedCount.toString().padEnd(8)} | ₹${grandTaxable.toFixed(2).padStart(15)} | ₹${grandCgst.toFixed(2).padStart(12)} | ₹${grandSgst.toFixed(2).padStart(12)}`);
    
    console.log('\n✅ Full import test completed successfully!');
    console.log('\n📌 View the data at:');
    console.log('   http://localhost:5174/gstr1');
    console.log('   Select: BCCPL Test Company → FY 2025-26 → April 2025');
    
  } catch (error) {
    console.error('❌ Error:', error);
  } finally {
    await pool.end();
  }
}

testFullAPIImport();

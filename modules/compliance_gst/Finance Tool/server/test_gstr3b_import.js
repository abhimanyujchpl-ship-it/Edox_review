const fs = require('fs');
const path = require('path');
const FormData = require('form-data');
const axios = require('axios');

// Test import GSTR-3B PDF
async function testImport() {
  const pdfPath = path.join(__dirname, 'uploads', 'sample_gstr3b.pdf');
  
  if (!fs.existsSync(pdfPath)) {
    console.error('PDF file not found:', pdfPath);
    process.exit(1);
  }
  
  console.log('Testing GSTR-3B PDF import...');
  console.log('PDF file:', pdfPath);
  
  // First, let's login to get a token
  try {
    console.log('Logging in...');
    const loginRes = await axios.post('http://localhost:5002/api/auth/login', {
      email: 'test@test.com',
      password: 'test123'
    });
    
    const token = loginRes.data.token || loginRes.data.data?.token;
    console.log('Login successful, got token:', token ? 'yes' : 'no');
    console.log('Login response:', JSON.stringify(loginRes.data, null, 2));
    
    // Create form data
    const formData = new FormData();
    formData.append('file', fs.createReadStream(pdfPath));
    formData.append('clientId', '5');
    formData.append('financialYearId', '4');
    formData.append('returnPeriod', '042025');
    
    console.log('Sending import request...');
    // Make import request
    const importRes = await axios.post('http://localhost:5002/api/gstr3b/import', formData, {
      headers: {
        ...formData.getHeaders(),
        'Authorization': `Bearer ${token}`
      }
    });
    
    console.log('\n✅ Import successful!');
    console.log('Response:', JSON.stringify(importRes.data, null, 2));
    
    // Verify data in database
    const pool = require('./config/database');
    const result = await pool.query(
      `SELECT id, client_id, return_period, is_frozen, gstin, legal_name, 
              outward_taxable_value, outward_taxable_cgst, outward_taxable_sgst,
              inward_reverse_charge_value, inward_reverse_charge_cgst, inward_reverse_charge_sgst,
              itc_net_cgst, itc_net_sgst,
              tax_payable_cgst, tax_payable_sgst, filing_status, arn
       FROM gstr3b_data 
       WHERE client_id = 5 AND return_period = '042025'`
    );
    
    if (result.rows.length > 0) {
      console.log('\n✅ Data verified in database:');
      console.log(JSON.stringify(result.rows[0], null, 2));
    } else {
      console.log('\n❌ No data found in database!');
    }
    
    process.exit(0);
  } catch (error) {
    console.error('\n❌ Error:', error.message);
    if (error.response) {
      console.error('Status:', error.response.status);
      console.error('Data:', JSON.stringify(error.response.data, null, 2));
    }
    if (error.code) {
      console.error('Code:', error.code);
    }
    process.exit(1);
  }
}

testImport().catch(err => {
  console.error('Uncaught error:', err);
  process.exit(1);
});

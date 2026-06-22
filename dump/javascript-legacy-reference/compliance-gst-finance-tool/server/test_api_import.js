// Direct test of GSTR-2B Excel import API
const fs = require('fs');
const path = require('path');
const FormData = require('form-data');
const axios = require('axios');

const API_URL = 'http://localhost:5102/api';

async function testImport() {
  try {
    // First login to get token
    console.log('Logging in...');
    const loginRes = await axios.post(`${API_URL}/auth/login`, {
      email: 'sai@test.com',
      password: 'password123'
    });
    const token = loginRes.data.data?.token || loginRes.data.token;
    console.log('Token:', token ? 'OK' : 'NO TOKEN');
    console.log('Login successful');

    // Prepare form data
    const filePath = path.join(__dirname, 'uploads', 'gstr2b_excel_test.xlsx');
    const form = new FormData();
    form.append('file', fs.createReadStream(filePath));
    form.append('clientId', '5');
    form.append('financialYearId', '4');
    form.append('returnPeriod', '042025');

    console.log('Uploading Excel file...');
    const importRes = await axios.post(`${API_URL}/gstr2b/import`, form, {
      headers: {
        ...form.getHeaders(),
        'Authorization': `Bearer ${token}`
      }
    });

    console.log('\nImport Response:');
    console.log(JSON.stringify(importRes.data, null, 2));

    // Verify data in database
    console.log('\nFetching data from database...');
    const dataRes = await axios.get(`${API_URL}/gstr2b/client/5`, {
      headers: { 'Authorization': `Bearer ${token}` },
      params: { financialYearId: 4, returnPeriod: '042025' }
    });

    console.log(`Total records in DB: ${dataRes.data.data?.records?.length || 0}`);
    if (dataRes.data.data?.records?.length > 0) {
      console.log('\nFirst 3 records:');
      dataRes.data.data.records.slice(0, 3).forEach((r, i) => {
        console.log(`${i+1}. ${r.supplier_gstin} | ${r.invoice_number} | ${r.taxable_value}`);
      });
    }

  } catch (error) {
    console.error('Error:', error.response?.data || error.message);
  }
}

testImport();

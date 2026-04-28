const axios = require('axios');

const API_URL = 'http://localhost:5002/api';

// Test credentials
const TEST_USER = {
  email: 'sai@test.com',
  password: 'password123'
};

async function testAPIs() {
  try {
    console.log('🧪 Testing GST Reconciliation Tool APIs\n');
    
    // 1. Login
    console.log('1️⃣ Testing Login...');
    const loginRes = await axios.post(`${API_URL}/auth/login`, TEST_USER);
    const token = loginRes.data.token;
    console.log('✅ Login successful');
    
    // Set default headers
    axios.defaults.headers.common['Authorization'] = `Bearer ${token}`;
    
    // 2. Get user info
    console.log('\n2️⃣ Testing Get User Info...');
    const meRes = await axios.get(`${API_URL}/auth/me`);
    console.log('✅ User info:', meRes.data.user.email);
    
    // 3. Get financial years for client
    const clientId = 2; // ABC Trading Company
    const financialYearId = 1;
    const returnPeriod = '102024';
    
    console.log(`\n3️⃣ Testing Financial Years API for client ${clientId}...`);
    const fyRes = await axios.get(`${API_URL}/financial-years/client/${clientId}`);
    console.log('✅ Financial Years:', fyRes.data.data?.financialYears?.length || 0, 'records');
    
    // 4. Test GSTR-1 API
    console.log(`\n4️⃣ Testing GSTR-1 API...`);
    const gstr1Res = await axios.get(`${API_URL}/gstr1/client/${clientId}`, {
      params: { financialYearId, returnPeriod }
    });
    console.log('✅ GSTR-1 Data:', gstr1Res.data.data?.records?.length || 0, 'records');
    
    // 5. Test GSTR-2B API
    console.log(`\n5️⃣ Testing GSTR-2B API...`);
    const gstr2bRes = await axios.get(`${API_URL}/gstr2b/client/${clientId}`, {
      params: { financialYearId, returnPeriod }
    });
    console.log('✅ GSTR-2B Data:', gstr2bRes.data.data?.records?.length || 0, 'records');
    
    // 6. Test GSTR-3B API
    console.log(`\n6️⃣ Testing GSTR-3B API...`);
    const gstr3bRes = await axios.get(`${API_URL}/gstr3b/client/${clientId}`, {
      params: { financialYearId, returnPeriod }
    });
    console.log('✅ GSTR-3B Data:', gstr3bRes.data.data?.records?.length || 0, 'records');
    
    // 7. Test Books Sales API
    console.log(`\n7️⃣ Testing Books Sales API...`);
    const salesRes = await axios.get(`${API_URL}/books/sales/client/${clientId}`, {
      params: { financialYearId, returnPeriod }
    });
    console.log('✅ Books Sales:', salesRes.data.data?.records?.length || 0, 'records');
    
    // 8. Test Books Purchases API
    console.log(`\n8️⃣ Testing Books Purchases API...`);
    const purchasesRes = await axios.get(`${API_URL}/books/purchases/client/${clientId}`, {
      params: { financialYearId, returnPeriod }
    });
    console.log('✅ Books Purchases:', purchasesRes.data.data?.records?.length || 0, 'records');
    
    console.log('\n\n🎉 All API tests passed successfully!');
    console.log('\n📊 Summary:');
    console.log(`   - Financial Years: ${fyRes.data.data?.financialYears?.length || 0}`);
    console.log(`   - GSTR-1: ${gstr1Res.data.data?.records?.length || 0} invoices`);
    console.log(`   - GSTR-2B: ${gstr2bRes.data.data?.records?.length || 0} invoices`);
    console.log(`   - GSTR-3B: ${gstr3bRes.data.data?.records?.length || 0} records`);
    console.log(`   - Books Sales: ${salesRes.data.data?.records?.length || 0} invoices`);
    console.log(`   - Books Purchases: ${purchasesRes.data.data?.records?.length || 0} invoices`);
    
  } catch (error) {
    console.error('\n❌ Test failed:', error.response?.data?.message || error.message);
    console.error('   Endpoint:', error.config?.url);
    console.error('   Status:', error.response?.status);
  }
}

testAPIs();

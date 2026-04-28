const axios = require('axios');

const API_BASE = 'http://localhost:5002';
const TEST_CLIENT_ID = 1;
const TEST_FY_ID = 9;

async function testEnhancements() {
  console.log('=== Testing Ledgers Enhancements ===\n');

  try {
    // Test 1: Fetch Credit Ledger
    console.log('1. Fetching Credit Ledger...');
    const creditResponse = await axios.get(
      `${API_BASE}/api/ledgers/credit/${TEST_CLIENT_ID}/${TEST_FY_ID}`,
      { withCredentials: true }
    );
    console.log(`✅ Credit Ledger: ${creditResponse.data.data.length} records`);
    console.log(`   Summary: Total Credit = ₹${creditResponse.data.summary.totalCredit?.total || 0}`);

    // Test 2: Fetch Cash Ledger
    console.log('\n2. Fetching Cash Ledger...');
    const cashResponse = await axios.get(
      `${API_BASE}/api/ledgers/cash/${TEST_CLIENT_ID}/${TEST_FY_ID}`,
      { withCredentials: true }
    );
    console.log(`✅ Cash Ledger: ${cashResponse.data.data.length} records`);
    console.log(`   Summary: Total Deposits IGST = ₹${cashResponse.data.summary.totalDeposits?.igst || 0}`);

    // Test 3: Fetch Liability Ledger
    console.log('\n3. Fetching Liability Ledger...');
    const liabilityResponse = await axios.get(
      `${API_BASE}/api/ledgers/liability/${TEST_CLIENT_ID}/${TEST_FY_ID}`,
      { withCredentials: true }
    );
    console.log(`✅ Liability Ledger: ${liabilityResponse.data.data.length} records`);
    console.log(`   Summary: Total GSTR-3B IGST = ₹${liabilityResponse.data.summary.totalGstr3b?.igst || 0}`);

    // Test 4: Test Update Endpoint (if there are unfrozen records)
    console.log('\n4. Testing Update Functionality...');
    const creditData = creditResponse.data.data;
    const unfrozenCredit = creditData.find(record => !record.is_frozen);
    
    if (unfrozenCredit) {
      console.log(`   Found unfrozen record ID: ${unfrozenCredit.id}`);
      
      // Try to update description
      const updateResponse = await axios.put(
        `${API_BASE}/api/ledgers/credit/update/${unfrozenCredit.id}`,
        {
          ...unfrozenCredit,
          description: 'Updated via API test - ' + new Date().toISOString(),
        },
        { withCredentials: true }
      );
      console.log(`✅ Update successful: ${updateResponse.data.message}`);
    } else {
      console.log('⚠️  No unfrozen records to test update');
    }

    // Test 5: Reconciliation Logic (manual)
    console.log('\n5. Testing Reconciliation Logic...');
    const liabilityData = liabilityResponse.data.data;
    let matchCount = 0;
    let mismatchCount = 0;
    
    liabilityData.forEach(liability => {
      const matchingCredits = creditData.filter(
        credit => credit.tax_period === liability.tax_period
      );
      
      const totalCredit = matchingCredits.reduce(
        (sum, item) => sum + parseFloat(item.credit_total || 0),
        0
      );
      
      const totalLiability = 
        parseFloat(liability.gstr3b_igst || 0) +
        parseFloat(liability.gstr3b_cgst || 0) +
        parseFloat(liability.gstr3b_sgst || 0);
      
      const difference = Math.abs(totalCredit - totalLiability);
      
      if (difference < 1) {
        matchCount++;
      } else {
        mismatchCount++;
        console.log(`   Period ${liability.tax_period}: Mismatch of ₹${difference.toFixed(2)}`);
      }
    });
    
    console.log(`✅ Reconciliation: ${matchCount} matched, ${mismatchCount} mismatches`);

    // Test 6: Chart Data Preparation
    console.log('\n6. Testing Chart Data Preparation...');
    const trendData = creditData.reduce((acc, item) => {
      const period = item.tax_period || 'Unknown';
      if (!acc[period]) {
        acc[period] = { period, credit: 0, debit: 0, count: 0 };
      }
      acc[period].credit += parseFloat(item.credit_total || 0);
      acc[period].debit += parseFloat(item.debit_total || 0);
      acc[period].count++;
      return acc;
    }, {});
    
    const chartPoints = Object.values(trendData);
    console.log(`✅ Chart Data: ${chartPoints.length} data points prepared`);
    chartPoints.slice(0, 3).forEach(point => {
      console.log(`   ${point.period}: ${point.count} records, Credit=₹${point.credit.toFixed(2)}`);
    });

    console.log('\n=== All Tests Completed Successfully! ===');
    console.log('\n📊 Summary:');
    console.log(`   Credit Ledger: ${creditData.length} records`);
    console.log(`   Cash Ledger: ${cashResponse.data.data.length} records`);
    console.log(`   Liability Ledger: ${liabilityData.length} records`);
    console.log(`   Reconciliation: ${matchCount} matched periods`);
    console.log(`   Chart Data Points: ${chartPoints.length}`);

  } catch (error) {
    console.error('❌ Test Failed:', error.message);
    if (error.response) {
      console.error('   Status:', error.response.status);
      console.error('   Error:', error.response.data);
    }
  }
}

// Run tests
testEnhancements();

const pool = require('../config/database');
const bcrypt = require('bcryptjs');

if (process.env.ALLOW_GST_SAMPLE_SEED !== 'true') {
  console.error(
    'Blocked sample seed run. Set ALLOW_GST_SAMPLE_SEED=true explicitly to run this script.'
  );
  process.exit(1);
}
if (String(process.env.NODE_ENV || '').toLowerCase() === 'production') {
  console.error('Blocked sample seed run in production environment.');
  process.exit(1);
}

/**
 * Comprehensive Test Data Generator
 * Creates 500+ transactions per month for each category:
 * - GSTR-1, GSTR-2B, E-Invoice, Sales, Purchases, GSTR-3B
 * 
 * Covers all reconciliation scenarios:
 * - B2B, B2CL, B2CS, SEZ, Nil Rated, Exempted
 * - Missing in Books / Missing in GST
 * - Value differences, GST differences
 * - Date mismatches, HSN mismatches
 * - Credit Note/Debit Note mismatches
 * - Tax rate differences
 * - Party name/GSTIN mismatches
 */

// Configuration
const CONFIG = {
  TRANSACTIONS_PER_MONTH: 500,
  FINANCIAL_YEAR: '2025-26',
  FY_START: '2025-04-01',
  FY_END: '2026-03-31',
  // Months to generate data for (April 2025 to February 2026)
  MONTHS: ['042025', '052025', '062025', '072025', '082025', '092025', '102025', '112025', '122025', '012026', '022026']
};

// Indian State Codes
const STATE_CODES = {
  '01': 'Jammu & Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh',
  '05': 'Uttarakhand', '06': 'Haryana', '07': 'Delhi', '08': 'Rajasthan',
  '09': 'Uttar Pradesh', '10': 'Bihar', '11': 'Sikkim', '12': 'Arunachal Pradesh',
  '13': 'Nagaland', '14': 'Manipur', '15': 'Mizoram', '16': 'Tripura',
  '17': 'Meghalaya', '18': 'Assam', '19': 'West Bengal', '20': 'Jharkhand',
  '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh', '24': 'Gujarat',
  '26': 'Dadra Nagar Haveli', '27': 'Maharashtra', '28': 'Andhra Pradesh (Old)',
  '29': 'Karnataka', '30': 'Goa', '31': 'Lakshadweep', '32': 'Kerala',
  '33': 'Tamil Nadu', '34': 'Puducherry', '35': 'Andaman Nicobar',
  '36': 'Telangana', '37': 'Andhra Pradesh', '38': 'Ladakh',
  '96': 'Other Country', '97': 'Other Territory'
};

// Invoice type distributions
const INVOICE_TYPES = ['B2B', 'B2CL', 'B2CS', 'SEZWP', 'SEZWOP', 'Export with IGST', 'Export without IGST', 'Nil Rated', 'Exempted'];
const NOTE_TYPES = ['Invoice', 'Credit Note', 'Debit Note'];
const TAX_RATES = [0, 5, 12, 18, 28];
const HSN_CODES = ['9983', '9984', '9985', '9986', '9987', '9988', '8471', '8544', '7318', '3926', '8536', '8423', '9403', '4819', '7308'];

// Mismatch types for reconciliation testing
const MISMATCH_TYPES = {
  EXACT_MATCH: 0,           // Perfect match
  VALUE_DIFF: 1,            // Taxable value difference
  GST_DIFF: 2,              // GST amount difference
  DATE_DIFF: 3,             // Invoice date mismatch
  HSN_DIFF: 4,              // HSN code mismatch
  TAX_RATE_DIFF: 5,         // Tax rate difference
  PARTY_NAME_DIFF: 6,       // Party name differs
  INVOICE_TYPE_DIFF: 7,     // B2B vs B2C mismatch
  MISSING_IN_BOOKS: 8,      // Present in GST, missing in books
  MISSING_IN_GST: 9,        // Present in books, missing in GST
  NOTE_TYPE_DIFF: 10,       // Invoice vs CN/DN mismatch
  PARTIAL_MATCH: 11,        // 80% match scenario
};

// Sample customer GSTINs from different states
const CUSTOMERS = [
  // Telangana (36) - Intra-state
  { gstin: '36AABCC0001E1Z1', name: 'Customer Alpha Traders', state: '36', tradeName: 'Alpha Traders' },
  { gstin: '36AABCC0002E2Z2', name: 'Customer Beta Enterprises', state: '36', tradeName: 'Beta Enterprises' },
  { gstin: '36AABCC0003E3Z3', name: 'Customer Gamma Industries', state: '36', tradeName: 'Gamma Industries' },
  { gstin: '36AABCC0004E4Z4', name: 'Customer Delta Corp', state: '36', tradeName: 'Delta Corp' },
  { gstin: '36AABCC0005E5Z5', name: 'Customer Epsilon Ltd', state: '36', tradeName: 'Epsilon Ltd' },
  // Karnataka (29) - Inter-state
  { gstin: '29AABCC0006E6Z6', name: 'Customer Zeta Bangalore', state: '29', tradeName: 'Zeta Bangalore' },
  { gstin: '29AABCC0007E7Z7', name: 'Customer Eta Systems', state: '29', tradeName: 'Eta Systems' },
  // Maharashtra (27)
  { gstin: '27AABCC0008E8Z8', name: 'Customer Theta Mumbai', state: '27', tradeName: 'Theta Mumbai' },
  { gstin: '27AABCC0009E9Z9', name: 'Customer Iota Pune', state: '27', tradeName: 'Iota Pune' },
  // Gujarat (24)
  { gstin: '24AABCC0010E1Z1', name: 'Customer Kappa Gujarat', state: '24', tradeName: 'Kappa Gujarat' },
  // Tamil Nadu (33)
  { gstin: '33AABCC0011E2Z2', name: 'Customer Lambda Chennai', state: '33', tradeName: 'Lambda Chennai' },
  // Delhi (07)
  { gstin: '07AABCC0012E3Z3', name: 'Customer Mu Delhi', state: '07', tradeName: 'Mu Delhi' },
  // Rajasthan (08)
  { gstin: '08AABCC0013E4Z4', name: 'Customer Nu Jaipur', state: '08', tradeName: 'Nu Jaipur' },
  // Punjab (03)
  { gstin: '03AABCC0014E5Z5', name: 'Customer Xi Punjab', state: '03', tradeName: 'Xi Punjab' },
  // West Bengal (19)
  { gstin: '19AABCC0015E6Z6', name: 'Customer Omicron Kolkata', state: '19', tradeName: 'Omicron Kolkata' },
  // B2C customers (Unregistered)
  { gstin: '', name: 'Walk-in Customer 1', state: '36', tradeName: 'Walk-in 1', unregistered: true },
  { gstin: '', name: 'Cash Sale Customer', state: '36', tradeName: 'Cash Sale', unregistered: true },
  // SEZ customers
  { gstin: '36AABCS0001E1Z1', name: 'SEZ Unit Alpha', state: '36', tradeName: 'SEZ Alpha', sez: true },
  { gstin: '27AABCS0002E2Z2', name: 'SEZ Unit Beta Mumbai', state: '27', tradeName: 'SEZ Beta', sez: true },
];

// Sample suppliers
const SUPPLIERS = [
  // Telangana (36)
  { gstin: '36AABCS1001E1Z1', name: 'Supplier Prime Traders', state: '36', tradeName: 'Prime Traders' },
  { gstin: '36AABCS1002E2Z2', name: 'Supplier Quick Supplies', state: '36', tradeName: 'Quick Supplies' },
  { gstin: '36AABCS1003E3Z3', name: 'Supplier Rapid Goods', state: '36', tradeName: 'Rapid Goods' },
  { gstin: '36AABCS1004E4Z4', name: 'Supplier Swift Services', state: '36', tradeName: 'Swift Services' },
  // Karnataka (29)
  { gstin: '29AABCS1005E5Z5', name: 'Supplier Bangalore Central', state: '29', tradeName: 'Bangalore Central' },
  { gstin: '29AABCS1006E6Z6', name: 'Supplier Mysore Traders', state: '29', tradeName: 'Mysore Traders' },
  // Maharashtra (27)
  { gstin: '27AABCS1007E7Z7', name: 'Supplier Maharashtra Goods', state: '27', tradeName: 'Maharashtra Goods' },
  { gstin: '27AABCS1008E8Z8', name: 'Supplier Mumbai Central', state: '27', tradeName: 'Mumbai Central' },
  // Gujarat (24)
  { gstin: '24AABCS1009E9Z9', name: 'Supplier Gujarat Exports', state: '24', tradeName: 'Gujarat Exports' },
  // Tamil Nadu (33)
  { gstin: '33AABCS1010E1Z1', name: 'Supplier Chennai Industries', state: '33', tradeName: 'Chennai Industries' },
  // Delhi (07)
  { gstin: '07AABCS1011E2Z2', name: 'Supplier Delhi Wholesale', state: '07', tradeName: 'Delhi Wholesale' },
  // Import supplier
  { gstin: '', name: 'Foreign Supplier Inc', state: '96', tradeName: 'Foreign Inc', import: true },
];

// Helper functions
function randomInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function randomElement(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function randomDecimal(min, max, decimals = 2) {
  return parseFloat((Math.random() * (max - min) + min).toFixed(decimals));
}

function generateInvoiceNumber(prefix, monthYear, seq) {
  return `${prefix}/${monthYear}/${String(seq).padStart(5, '0')}`;
}

function padMonth(month) {
  return String(month).padStart(2, '0');
}

function getInvoiceDate(monthYear, dayRange = [1, 28]) {
  const month = parseInt(monthYear.substring(0, 2));
  const year = parseInt(monthYear.substring(2));
  const day = randomInt(dayRange[0], dayRange[1]);
  return new Date(year, month - 1, day);
}

function formatDate(date) {
  return date.toISOString().split('T')[0];
}

function calculateGST(taxableValue, taxRate, isIGST) {
  const taxAmount = (taxableValue * taxRate) / 100;
  return {
    igst: isIGST ? taxAmount : 0,
    cgst: isIGST ? 0 : taxAmount / 2,
    sgst: isIGST ? 0 : taxAmount / 2
  };
}

function generateIRN() {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let irn = '';
  for (let i = 0; i < 64; i++) {
    irn += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return irn;
}

// Distribution of mismatch scenarios
function getMismatchDistribution(totalTransactions) {
  // Distribution percentages
  const distribution = {
    [MISMATCH_TYPES.EXACT_MATCH]: 0.45,        // 45% exact matches
    [MISMATCH_TYPES.VALUE_DIFF]: 0.08,          // 8% value differences
    [MISMATCH_TYPES.GST_DIFF]: 0.05,            // 5% GST differences
    [MISMATCH_TYPES.DATE_DIFF]: 0.05,           // 5% date mismatches
    [MISMATCH_TYPES.HSN_DIFF]: 0.03,            // 3% HSN mismatches
    [MISMATCH_TYPES.TAX_RATE_DIFF]: 0.04,       // 4% tax rate differences
    [MISMATCH_TYPES.PARTY_NAME_DIFF]: 0.03,     // 3% party name differences
    [MISMATCH_TYPES.INVOICE_TYPE_DIFF]: 0.04,   // 4% B2B/B2C mismatches
    [MISMATCH_TYPES.MISSING_IN_BOOKS]: 0.08,    // 8% missing in books
    [MISMATCH_TYPES.MISSING_IN_GST]: 0.08,      // 8% missing in GST
    [MISMATCH_TYPES.NOTE_TYPE_DIFF]: 0.03,      // 3% CN/DN mismatches
    [MISMATCH_TYPES.PARTIAL_MATCH]: 0.04,       // 4% 80% matches
  };
  
  const result = [];
  let remaining = totalTransactions;
  
  Object.entries(distribution).forEach(([type, percentage]) => {
    const count = Math.floor(totalTransactions * percentage);
    for (let i = 0; i < count; i++) {
      result.push(parseInt(type));
    }
    remaining -= count;
  });
  
  // Fill remaining with exact matches
  for (let i = 0; i < remaining; i++) {
    result.push(MISMATCH_TYPES.EXACT_MATCH);
  }
  
  // Shuffle
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  
  return result;
}

// Invoice type distribution
function getInvoiceTypeDistribution(totalTransactions) {
  const distribution = {
    'B2B': 0.50,           // 50% B2B
    'B2CL': 0.10,          // 10% B2CL (Large)
    'B2CS': 0.15,          // 15% B2CS (Small)
    'SEZWP': 0.05,         // 5% SEZ with payment
    'SEZWOP': 0.03,        // 3% SEZ without payment
    'Export with IGST': 0.04,  // 4% Exports with IGST
    'Export without IGST': 0.03, // 3% Exports without IGST
    'Nil Rated': 0.05,     // 5% Nil rated
    'Exempted': 0.05,      // 5% Exempted
  };
  
  const result = [];
  let remaining = totalTransactions;
  
  Object.entries(distribution).forEach(([type, percentage]) => {
    const count = Math.floor(totalTransactions * percentage);
    for (let i = 0; i < count; i++) {
      result.push(type);
    }
    remaining -= count;
  });
  
  for (let i = 0; i < remaining; i++) {
    result.push('B2B');
  }
  
  // Shuffle
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  
  return result;
}

async function seedMassiveTestData() {
  console.log('🚀 Starting MASSIVE test data generation...\n');
  console.log('📊 Configuration:');
  console.log(`   Transactions per month: ${CONFIG.TRANSACTIONS_PER_MONTH}`);
  console.log(`   Financial Year: ${CONFIG.FINANCIAL_YEAR}`);
  console.log(`   Months: ${CONFIG.MONTHS.length}`);
  console.log(`   Total transactions per category: ${CONFIG.TRANSACTIONS_PER_MONTH * CONFIG.MONTHS.length}\n`);

  try {
    // =====================================
    // 1. ENSURE SCHEMA IS UP TO DATE
    // =====================================
    console.log('📋 Ensuring database schema is up to date...');
    
    await pool.query(`
      ALTER TABLE books_sales 
      ADD COLUMN IF NOT EXISTS return_period VARCHAR(10),
      ADD COLUMN IF NOT EXISTS invoice_type VARCHAR(50) DEFAULT 'B2B',
      ADD COLUMN IF NOT EXISTS tax_rate DECIMAL(5,2) DEFAULT 0,
      ADD COLUMN IF NOT EXISTS reverse_charge VARCHAR(10),
      ADD COLUMN IF NOT EXISTS applicable_tax_rate_pct DECIMAL(5,2),
      ADD COLUMN IF NOT EXISTS note_type VARCHAR(20),
      ADD COLUMN IF NOT EXISTS ecommerce_gstin VARCHAR(15),
      ADD COLUMN IF NOT EXISTS other_amount DECIMAL(15,2) DEFAULT 0,
      ADD COLUMN IF NOT EXISTS sales_ledger_name VARCHAR(255),
      ADD COLUMN IF NOT EXISTS vch_type VARCHAR(50),
      ADD COLUMN IF NOT EXISTS voucher_reference VARCHAR(100),
      ADD COLUMN IF NOT EXISTS hsn_code VARCHAR(20),
      ADD COLUMN IF NOT EXISTS description TEXT;
    `);
    
    await pool.query(`
      ALTER TABLE books_purchases 
      ADD COLUMN IF NOT EXISTS return_period VARCHAR(10),
      ADD COLUMN IF NOT EXISTS invoice_type VARCHAR(50) DEFAULT 'B2B',
      ADD COLUMN IF NOT EXISTS tax_rate DECIMAL(5,2) DEFAULT 0,
      ADD COLUMN IF NOT EXISTS ledger_name VARCHAR(255),
      ADD COLUMN IF NOT EXISTS expense_category VARCHAR(255),
      ADD COLUMN IF NOT EXISTS book_voucher_number VARCHAR(100),
      ADD COLUMN IF NOT EXISTS book_voucher_date DATE,
      ADD COLUMN IF NOT EXISTS voucher_type VARCHAR(50),
      ADD COLUMN IF NOT EXISTS reverse_charge VARCHAR(10),
      ADD COLUMN IF NOT EXISTS applicable_tax_rate_pct DECIMAL(5,2),
      ADD COLUMN IF NOT EXISTS note_type VARCHAR(20),
      ADD COLUMN IF NOT EXISTS other_amount DECIMAL(15,2) DEFAULT 0,
      ADD COLUMN IF NOT EXISTS hsn_code VARCHAR(20),
      ADD COLUMN IF NOT EXISTS description TEXT;
    `);
    
    await pool.query(`
      ALTER TABLE gstr1_data 
      ADD COLUMN IF NOT EXISTS party_gstin VARCHAR(15),
      ADD COLUMN IF NOT EXISTS tax_rate DECIMAL(5,2) DEFAULT 0,
      ADD COLUMN IF NOT EXISTS hsn_code VARCHAR(20),
      ADD COLUMN IF NOT EXISTS description TEXT,
      ADD COLUMN IF NOT EXISTS note_type VARCHAR(20),
      ADD COLUMN IF NOT EXISTS note_number VARCHAR(100),
      ADD COLUMN IF NOT EXISTS note_date DATE;
    `);
    
    await pool.query(`
      ALTER TABLE gstr2b_data 
      ADD COLUMN IF NOT EXISTS tax_rate DECIMAL(5,2) DEFAULT 0,
      ADD COLUMN IF NOT EXISTS hsn_code VARCHAR(20),
      ADD COLUMN IF NOT EXISTS description TEXT,
      ADD COLUMN IF NOT EXISTS invoice_type VARCHAR(50);
    `);
    
    await pool.query(`
      ALTER TABLE e_invoice_data 
      ADD COLUMN IF NOT EXISTS hsn_code VARCHAR(20),
      ADD COLUMN IF NOT EXISTS description TEXT;
    `);
    
    console.log('✅ Schema updated\n');

    // =====================================
    // 2. GET OR CREATE USER
    // =====================================
    console.log('👤 Setting up user...');
    
    let userResult = await pool.query(`SELECT id FROM users WHERE email = $1`, ['sai@test.com']);
    let userId;
    
    if (userResult.rows.length === 0) {
      const hashedPassword = await bcrypt.hash('password123', 10);
      userResult = await pool.query(
        `INSERT INTO users (email, password, name, phone, is_verified, is_active)
         VALUES ($1, $2, $3, $4, true, true) RETURNING id`,
        ['sai@test.com', hashedPassword, 'Sai Kumar', '8143772362']
      );
      userId = userResult.rows[0].id;
      console.log('✅ User created');
    } else {
      userId = userResult.rows[0].id;
      console.log('✅ User found');
    }

    // =====================================
    // 3. GET OR CREATE WORKSPACE
    // =====================================
    console.log('🏢 Setting up workspace...');
    
    let workspaceResult = await pool.query(
      `SELECT id FROM workspaces WHERE owner_id = $1 AND name = $2`,
      [userId, 'Sai CA Practice']
    );
    let workspaceId;
    
    if (workspaceResult.rows.length === 0) {
      workspaceResult = await pool.query(
        `INSERT INTO workspaces (name, description, owner_id)
         VALUES ($1, $2, $3) RETURNING id`,
        ['Sai CA Practice', 'Sample CA Practice for comprehensive testing', userId]
      );
      workspaceId = workspaceResult.rows[0].id;
      await pool.query(
        `INSERT INTO workspace_members (workspace_id, user_id, role)
         VALUES ($1, $2, 'owner') ON CONFLICT DO NOTHING`,
        [workspaceId, userId]
      );
      console.log('✅ Workspace created');
    } else {
      workspaceId = workspaceResult.rows[0].id;
      console.log('✅ Workspace found');
    }

    // =====================================
    // 4. CREATE TEST CLIENT
    // =====================================
    console.log('\n👥 Creating test client...');
    
    const testClient = {
      name: 'Comprehensive Test Corporation Pvt Ltd',
      gstin: '36AADCT9876E1ZQ',
      trade_name: 'CTC Solutions',
      legal_name: 'Comprehensive Test Corporation Pvt Ltd',
      address: '100, Test Building, Financial District, Hyderabad',
      state: 'Telangana',
      state_code: '36',
      email: 'accounts@ctc-test.com',
      phone: '9999888877',
      registration_type: 'Regular',
    };

    let clientResult = await pool.query(
      `SELECT id FROM clients WHERE workspace_id = $1 AND gstin = $2`,
      [workspaceId, testClient.gstin]
    );
    let clientId;
    
    if (clientResult.rows.length === 0) {
      clientResult = await pool.query(
        `INSERT INTO clients (workspace_id, name, gstin, trade_name, legal_name, address, state, state_code, email, phone, registration_type)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
        [workspaceId, testClient.name, testClient.gstin, testClient.trade_name, testClient.legal_name, 
         testClient.address, testClient.state, testClient.state_code, testClient.email, testClient.phone, testClient.registration_type]
      );
      console.log(`✅ Client created: ${testClient.name}`);
    } else {
      console.log(`✅ Client exists: ${testClient.name}`);
    }
    clientId = clientResult.rows[0].id;

    // =====================================
    // 5. CREATE FINANCIAL YEAR
    // =====================================
    console.log('📅 Creating financial year...');
    
    let fyResult = await pool.query(
      `SELECT id FROM financial_years WHERE client_id = $1 AND name = $2`,
      [clientId, `FY ${CONFIG.FINANCIAL_YEAR}`]
    );
    let fyId;
    
    if (fyResult.rows.length === 0) {
      fyResult = await pool.query(
        `INSERT INTO financial_years (client_id, year_start, year_end, name, is_active)
         VALUES ($1, $2, $3, $4, true) RETURNING id`,
        [clientId, CONFIG.FY_START, CONFIG.FY_END, `FY ${CONFIG.FINANCIAL_YEAR}`]
      );
      console.log(`✅ Financial year created: FY ${CONFIG.FINANCIAL_YEAR}`);
    } else {
      console.log(`✅ Financial year exists: FY ${CONFIG.FINANCIAL_YEAR}`);
    }
    fyId = fyResult.rows[0].id;

    // =====================================
    // 6. GENERATE DATA FOR EACH MONTH
    // =====================================
    console.log('\n📊 Generating massive test data...\n');
    
    let totalGstr1 = 0, totalGstr2b = 0, totalSales = 0, totalPurchases = 0, totalEinvoice = 0, totalGstr3b = 0;
    
    for (const monthYear of CONFIG.MONTHS) {
      const month = parseInt(monthYear.substring(0, 2));
      const year = parseInt(monthYear.substring(2));
      const monthName = new Date(year, month - 1, 1).toLocaleString('default', { month: 'long', year: 'numeric' });
      
      console.log(`\n📅 Processing ${monthName}...`);
      
      // Clear existing data for this period
      console.log('   🗑️ Clearing existing data...');
      await pool.query(`DELETE FROM gstr1_data WHERE client_id = $1 AND return_period = $2`, [clientId, monthYear]);
      await pool.query(`DELETE FROM gstr2b_data WHERE client_id = $1 AND return_period = $2`, [clientId, monthYear]);
      await pool.query(`DELETE FROM books_sales WHERE client_id = $1 AND return_period = $2`, [clientId, monthYear]);
      await pool.query(`DELETE FROM books_purchases WHERE client_id = $1 AND return_period = $2`, [clientId, monthYear]);
      await pool.query(`DELETE FROM e_invoice_data WHERE client_id = $1 AND return_period = $2`, [clientId, monthYear]);
      await pool.query(`DELETE FROM gstr3b_data WHERE client_id = $1 AND return_period = $2`, [clientId, monthYear]);
      
      // Get distributions for this month
      const mismatchDistribution = getMismatchDistribution(CONFIG.TRANSACTIONS_PER_MONTH);
      const invoiceTypeDistribution = getInvoiceTypeDistribution(CONFIG.TRANSACTIONS_PER_MONTH);
      
      // Accumulators for GSTR-3B
      let gstr3bTotals = {
        outward_taxable: 0, outward_igst: 0, outward_cgst: 0, outward_sgst: 0,
        itc_igst: 0, itc_cgst: 0, itc_sgst: 0,
        nil_rated: 0, exempted: 0
      };
      
      // ===== SALES DATA (GSTR-1, Books Sales, E-Invoice) =====
      console.log(`   📤 Generating ${CONFIG.TRANSACTIONS_PER_MONTH} sales transactions...`);
      
      const gstr1Batch = [];
      const salesBatch = [];
      const einvoiceBatch = [];
      
      for (let i = 0; i < CONFIG.TRANSACTIONS_PER_MONTH; i++) {
        const mismatchType = mismatchDistribution[i];
        const invoiceType = invoiceTypeDistribution[i];
        const noteType = i % 20 === 19 ? randomElement(['Credit Note', 'Debit Note']) : 'Invoice';
        
        // Select customer based on invoice type
        let customer;
        if (invoiceType === 'B2CS' || invoiceType === 'B2CL') {
          // Unregistered or high-value unregistered
          customer = invoiceType === 'B2CL' 
            ? { ...randomElement(CUSTOMERS.filter(c => !c.unregistered && c.state !== '36')), gstin: '' }
            : randomElement(CUSTOMERS.filter(c => c.unregistered)) || CUSTOMERS[15];
        } else if (invoiceType.includes('SEZ')) {
          customer = randomElement(CUSTOMERS.filter(c => c.sez)) || CUSTOMERS[17];
        } else if (invoiceType.includes('Export')) {
          customer = { gstin: '', name: 'Foreign Customer LLC', state: '96', tradeName: 'Foreign Customer' };
        } else {
          customer = randomElement(CUSTOMERS.filter(c => !c.unregistered && !c.sez));
        }
        
        // Determine tax rate based on invoice type
        let taxRate;
        if (invoiceType === 'Nil Rated' || invoiceType === 'Exempted' || invoiceType === 'Export without IGST' || invoiceType === 'SEZWOP') {
          taxRate = 0;
        } else {
          taxRate = randomElement([5, 12, 18, 28]);
        }
        
        const isIGST = customer.state !== '36';
        const invoiceDate = getInvoiceDate(monthYear);
        
        // Base invoice values
        let taxableValue = randomDecimal(5000, 250000, 2);
        if (invoiceType === 'B2CL') taxableValue = randomDecimal(250001, 500000, 2);
        if (invoiceType === 'B2CS') taxableValue = randomDecimal(1000, 249999, 2);
        
        const gst = calculateGST(taxableValue, taxRate, isIGST);
        const invoiceValue = taxableValue + gst.igst + gst.cgst + gst.sgst;
        const hsnCode = randomElement(HSN_CODES);
        
        // Base invoice object
        const baseInvoice = {
          invoice_number: generateInvoiceNumber('INV', monthYear, i + 1),
          invoice_date: formatDate(invoiceDate),
          receiver_gstin: customer.gstin,
          receiver_name: customer.name,
          place_of_supply: isIGST ? customer.state : '36',
          invoice_type: invoiceType,
          note_type: noteType,
          taxable_value: taxableValue,
          tax_rate: taxRate,
          ...gst,
          cess: 0,
          invoice_value: invoiceValue,
          hsn_code: hsnCode,
          description: `Product/Service ${i + 1}`,
        };
        
        // Create GSTR-1 record (unless missing in GST scenario)
        if (mismatchType !== MISMATCH_TYPES.MISSING_IN_GST) {
          gstr1Batch.push({
            client_id: clientId,
            financial_year_id: fyId,
            return_period: monthYear,
            ...baseInvoice,
            party_gstin: customer.gstin,
          });
          
          // Accumulate for GSTR-3B
          if (invoiceType === 'Nil Rated') {
            gstr3bTotals.nil_rated += taxableValue;
          } else if (invoiceType === 'Exempted') {
            gstr3bTotals.exempted += taxableValue;
          } else {
            gstr3bTotals.outward_taxable += taxableValue;
            gstr3bTotals.outward_igst += gst.igst;
            gstr3bTotals.outward_cgst += gst.cgst;
            gstr3bTotals.outward_sgst += gst.sgst;
          }
        }
        
        // Create Books Sales record (with potential mismatches)
        if (mismatchType !== MISMATCH_TYPES.MISSING_IN_BOOKS) {
          let salesRecord = { ...baseInvoice };
          
          // Apply mismatch based on type
          switch (mismatchType) {
            case MISMATCH_TYPES.VALUE_DIFF:
              salesRecord.taxable_value = taxableValue + randomDecimal(-5000, 5000, 2);
              salesRecord.invoice_value = salesRecord.taxable_value * (1 + taxRate / 100);
              break;
            case MISMATCH_TYPES.GST_DIFF:
              const gstDiff = randomDecimal(-500, 500, 2);
              if (isIGST) {
                salesRecord.igst += gstDiff;
              } else {
                salesRecord.cgst += gstDiff / 2;
                salesRecord.sgst += gstDiff / 2;
              }
              salesRecord.invoice_value = salesRecord.taxable_value + salesRecord.igst + salesRecord.cgst + salesRecord.sgst;
              break;
            case MISMATCH_TYPES.DATE_DIFF:
              const dateDiff = randomInt(-5, 5);
              const newDate = new Date(invoiceDate);
              newDate.setDate(newDate.getDate() + dateDiff);
              salesRecord.invoice_date = formatDate(newDate);
              break;
            case MISMATCH_TYPES.HSN_DIFF:
              salesRecord.hsn_code = randomElement(HSN_CODES.filter(h => h !== hsnCode)) || '9999';
              break;
            case MISMATCH_TYPES.TAX_RATE_DIFF:
              const newRate = randomElement(TAX_RATES.filter(r => r !== taxRate && r > 0)) || 18;
              salesRecord.tax_rate = newRate;
              const newGst = calculateGST(taxableValue, newRate, isIGST);
              salesRecord = { ...salesRecord, ...newGst };
              salesRecord.invoice_value = taxableValue + newGst.igst + newGst.cgst + newGst.sgst;
              break;
            case MISMATCH_TYPES.PARTY_NAME_DIFF:
              salesRecord.receiver_name = customer.tradeName + ' (Books)';
              break;
            case MISMATCH_TYPES.INVOICE_TYPE_DIFF:
              if (invoiceType === 'B2B') salesRecord.invoice_type = 'B2CS';
              else if (invoiceType === 'B2CS') salesRecord.invoice_type = 'B2B';
              else if (invoiceType === 'B2CL') salesRecord.invoice_type = 'B2B';
              break;
            case MISMATCH_TYPES.NOTE_TYPE_DIFF:
              if (noteType === 'Invoice') salesRecord.note_type = 'Credit Note';
              else salesRecord.note_type = 'Invoice';
              break;
            case MISMATCH_TYPES.PARTIAL_MATCH:
              // 80% match - multiple small differences
              salesRecord.taxable_value = taxableValue + randomDecimal(-100, 100, 2);
              salesRecord.receiver_name = customer.tradeName;
              break;
          }
          
          salesBatch.push({
            client_id: clientId,
            financial_year_id: fyId,
            return_period: monthYear,
            invoice_number: salesRecord.invoice_number,
            invoice_date: salesRecord.invoice_date,
            customer_gstin: salesRecord.receiver_gstin,
            customer_name: salesRecord.receiver_name,
            place_of_supply: salesRecord.place_of_supply,
            invoice_type: salesRecord.invoice_type,
            note_type: salesRecord.note_type,
            taxable_value: salesRecord.taxable_value,
            tax_rate: salesRecord.tax_rate,
            igst: salesRecord.igst,
            cgst: salesRecord.cgst,
            sgst: salesRecord.sgst,
            cess: 0,
            invoice_value: salesRecord.invoice_value,
            hsn_code: salesRecord.hsn_code,
            description: salesRecord.description,
            sales_ledger_name: 'Sales Account',
            vch_type: noteType === 'Invoice' ? 'Sales' : noteType,
          });
        }
        
        // Create E-Invoice record (for B2B transactions > 5 crore threshold, but we'll include more for testing)
        if (invoiceType === 'B2B' && customer.gstin && mismatchType !== MISMATCH_TYPES.MISSING_IN_GST) {
          einvoiceBatch.push({
            client_id: clientId,
            financial_year_id: fyId,
            return_period: monthYear,
            document_type: noteType === 'Invoice' ? 'INV' : (noteType === 'Credit Note' ? 'CRN' : 'DBN'),
            receiver_gstin: customer.gstin,
            receiver_name: customer.name,
            invoice_number: baseInvoice.invoice_number,
            invoice_date: baseInvoice.invoice_date,
            invoice_value: baseInvoice.invoice_value,
            place_of_supply: baseInvoice.place_of_supply,
            invoice_type: invoiceType,
            rate: taxRate,
            taxable_value: baseInvoice.taxable_value,
            igst: baseInvoice.igst,
            cgst: baseInvoice.cgst,
            sgst: baseInvoice.sgst,
            cess: 0,
            note_type: noteType !== 'Invoice' ? noteType : null,
            irn: generateIRN(),
            irn_date: baseInvoice.invoice_date,
            einvoice_status: 'Generated',
            hsn_code: hsnCode,
            description: baseInvoice.description,
          });
        }
      }
      
      // Add extra sales only in books (missing in GST)
      const extraBooksSales = 20;
      for (let i = 0; i < extraBooksSales; i++) {
        const customer = randomElement(CUSTOMERS.filter(c => !c.unregistered));
        const isIGST = customer.state !== '36';
        const taxRate = randomElement([5, 12, 18, 28]);
        const taxableValue = randomDecimal(10000, 100000, 2);
        const gst = calculateGST(taxableValue, taxRate, isIGST);
        
        salesBatch.push({
          client_id: clientId,
          financial_year_id: fyId,
          return_period: monthYear,
          invoice_number: generateInvoiceNumber('BINV', monthYear, i + 1),
          invoice_date: formatDate(getInvoiceDate(monthYear)),
          customer_gstin: customer.gstin,
          customer_name: customer.name,
          place_of_supply: isIGST ? customer.state : '36',
          invoice_type: 'B2B',
          note_type: 'Invoice',
          taxable_value: taxableValue,
          tax_rate: taxRate,
          ...gst,
          cess: 0,
          invoice_value: taxableValue + gst.igst + gst.cgst + gst.sgst,
          hsn_code: randomElement(HSN_CODES),
          description: `Books Only Sale ${i + 1}`,
          sales_ledger_name: 'Sales Account',
          vch_type: 'Sales',
        });
      }
      
      // Batch insert GSTR-1
      if (gstr1Batch.length > 0) {
        const gstr1Values = gstr1Batch.map((r, idx) => 
          `($1, $2, $3, $${idx * 17 + 4}, $${idx * 17 + 5}, $${idx * 17 + 6}, $${idx * 17 + 7}, $${idx * 17 + 8}, $${idx * 17 + 9}, $${idx * 17 + 10}, $${idx * 17 + 11}, $${idx * 17 + 12}, $${idx * 17 + 13}, $${idx * 17 + 14}, $${idx * 17 + 15}, $${idx * 17 + 16}, $${idx * 17 + 17}, $${idx * 17 + 18}, $${idx * 17 + 19}, $${idx * 17 + 20})`
        );
        
        // Insert in batches of 100
        for (let batch = 0; batch < gstr1Batch.length; batch += 100) {
          const batchRecords = gstr1Batch.slice(batch, batch + 100);
          const params = [clientId, fyId, monthYear];
          batchRecords.forEach(r => {
            params.push(r.invoice_type, r.receiver_gstin, r.receiver_name, r.party_gstin,
              r.invoice_number, r.invoice_date, r.invoice_value, r.place_of_supply,
              r.taxable_value, r.tax_rate, r.igst, r.cgst, r.sgst, r.cess, r.hsn_code, r.description, r.note_type);
          });
          
          const placeholders = batchRecords.map((_, idx) => 
            `($1, $2, $3, $${idx * 17 + 4}, $${idx * 17 + 5}, $${idx * 17 + 6}, $${idx * 17 + 7}, $${idx * 17 + 8}, $${idx * 17 + 9}, $${idx * 17 + 10}, $${idx * 17 + 11}, $${idx * 17 + 12}, $${idx * 17 + 13}, $${idx * 17 + 14}, $${idx * 17 + 15}, $${idx * 17 + 16}, $${idx * 17 + 17}, $${idx * 17 + 18}, $${idx * 17 + 19}, $${idx * 17 + 20})`
          ).join(',');
          
          await pool.query(`
            INSERT INTO gstr1_data (client_id, financial_year_id, return_period, invoice_type, receiver_gstin, receiver_name, party_gstin, invoice_number, invoice_date, invoice_value, place_of_supply, taxable_value, tax_rate, igst, cgst, sgst, cess, hsn_code, description, note_type)
            VALUES ${placeholders}
          `, params);
        }
        totalGstr1 += gstr1Batch.length;
      }
      console.log(`      ✅ GSTR-1: ${gstr1Batch.length} records`);
      
      // Batch insert Books Sales
      if (salesBatch.length > 0) {
        for (let batch = 0; batch < salesBatch.length; batch += 100) {
          const batchRecords = salesBatch.slice(batch, batch + 100);
          const params = [clientId, fyId, monthYear];
          batchRecords.forEach(r => {
            params.push(r.invoice_number, r.invoice_date, r.customer_gstin, r.customer_name,
              r.place_of_supply, r.invoice_type, r.note_type, r.taxable_value, r.tax_rate,
              r.igst, r.cgst, r.sgst, r.cess, r.invoice_value, r.hsn_code, r.description,
              r.sales_ledger_name, r.vch_type);
          });
          
          const placeholders = batchRecords.map((_, idx) => 
            `($1, $2, $3, $${idx * 18 + 4}, $${idx * 18 + 5}, $${idx * 18 + 6}, $${idx * 18 + 7}, $${idx * 18 + 8}, $${idx * 18 + 9}, $${idx * 18 + 10}, $${idx * 18 + 11}, $${idx * 18 + 12}, $${idx * 18 + 13}, $${idx * 18 + 14}, $${idx * 18 + 15}, $${idx * 18 + 16}, $${idx * 18 + 17}, $${idx * 18 + 18}, $${idx * 18 + 19}, $${idx * 18 + 20}, $${idx * 18 + 21})`
          ).join(',');
          
          await pool.query(`
            INSERT INTO books_sales (client_id, financial_year_id, return_period, invoice_number, invoice_date, customer_gstin, customer_name, place_of_supply, invoice_type, note_type, taxable_value, tax_rate, igst, cgst, sgst, cess, invoice_value, hsn_code, description, sales_ledger_name, vch_type)
            VALUES ${placeholders}
          `, params);
        }
        totalSales += salesBatch.length;
      }
      console.log(`      ✅ Books Sales: ${salesBatch.length} records`);
      
      // Batch insert E-Invoice
      if (einvoiceBatch.length > 0) {
        for (let batch = 0; batch < einvoiceBatch.length; batch += 100) {
          const batchRecords = einvoiceBatch.slice(batch, batch + 100);
          const params = [clientId, fyId, monthYear];
          batchRecords.forEach(r => {
            params.push(r.document_type, r.receiver_gstin, r.receiver_name, r.invoice_number,
              r.invoice_date, r.invoice_value, r.place_of_supply, r.invoice_type, r.rate,
              r.taxable_value, r.igst, r.cgst, r.sgst, r.cess, r.note_type, r.irn, r.irn_date,
              r.einvoice_status, r.hsn_code, r.description);
          });
          
          const placeholders = batchRecords.map((_, idx) => 
            `($1, $2, $3, $${idx * 20 + 4}, $${idx * 20 + 5}, $${idx * 20 + 6}, $${idx * 20 + 7}, $${idx * 20 + 8}, $${idx * 20 + 9}, $${idx * 20 + 10}, $${idx * 20 + 11}, $${idx * 20 + 12}, $${idx * 20 + 13}, $${idx * 20 + 14}, $${idx * 20 + 15}, $${idx * 20 + 16}, $${idx * 20 + 17}, $${idx * 20 + 18}, $${idx * 20 + 19}, $${idx * 20 + 20}, $${idx * 20 + 21}, $${idx * 20 + 22}, $${idx * 20 + 23})`
          ).join(',');
          
          await pool.query(`
            INSERT INTO e_invoice_data (client_id, financial_year_id, return_period, document_type, receiver_gstin, receiver_name, invoice_number, invoice_date, invoice_value, place_of_supply, invoice_type, rate, taxable_value, igst, cgst, sgst, cess, note_type, irn, irn_date, einvoice_status, hsn_code, description)
            VALUES ${placeholders}
          `, params);
        }
        totalEinvoice += einvoiceBatch.length;
      }
      console.log(`      ✅ E-Invoice: ${einvoiceBatch.length} records`);
      
      // ===== PURCHASE DATA (GSTR-2B, Books Purchases) =====
      console.log(`   📥 Generating ${CONFIG.TRANSACTIONS_PER_MONTH} purchase transactions...`);
      
      const gstr2bBatch = [];
      const purchasesBatch = [];
      const purchaseMismatchDistribution = getMismatchDistribution(CONFIG.TRANSACTIONS_PER_MONTH);
      
      for (let i = 0; i < CONFIG.TRANSACTIONS_PER_MONTH; i++) {
        const mismatchType = purchaseMismatchDistribution[i];
        const supplier = randomElement(SUPPLIERS.filter(s => !s.import));
        const isIGST = supplier.state !== '36';
        const taxRate = randomElement([5, 12, 18, 28]);
        const invoiceDate = getInvoiceDate(monthYear);
        const taxableValue = randomDecimal(5000, 200000, 2);
        const gst = calculateGST(taxableValue, taxRate, isIGST);
        const invoiceValue = taxableValue + gst.igst + gst.cgst + gst.sgst;
        const hsnCode = randomElement(HSN_CODES);
        
        const baseInvoice = {
          invoice_number: generateInvoiceNumber('SUP', monthYear, i + 1),
          invoice_date: formatDate(invoiceDate),
          supplier_gstin: supplier.gstin,
          supplier_name: supplier.name,
          place_of_supply: '36',
          invoice_type: 'B2B',
          taxable_value: taxableValue,
          tax_rate: taxRate,
          ...gst,
          cess: 0,
          invoice_value: invoiceValue,
          itc_availability: 'Y',
          hsn_code: hsnCode,
          description: `Purchase Item ${i + 1}`,
        };
        
        // Create GSTR-2B record (unless missing in GST scenario)
        if (mismatchType !== MISMATCH_TYPES.MISSING_IN_GST) {
          gstr2bBatch.push({
            client_id: clientId,
            financial_year_id: fyId,
            return_period: monthYear,
            ...baseInvoice,
          });
          
          // Accumulate ITC for GSTR-3B
          gstr3bTotals.itc_igst += gst.igst;
          gstr3bTotals.itc_cgst += gst.cgst;
          gstr3bTotals.itc_sgst += gst.sgst;
        }
        
        // Create Books Purchases record (with potential mismatches)
        if (mismatchType !== MISMATCH_TYPES.MISSING_IN_BOOKS) {
          let purchaseRecord = { ...baseInvoice };
          
          // Apply mismatch based on type
          switch (mismatchType) {
            case MISMATCH_TYPES.VALUE_DIFF:
              purchaseRecord.taxable_value = taxableValue + randomDecimal(-3000, 3000, 2);
              purchaseRecord.invoice_value = purchaseRecord.taxable_value * (1 + taxRate / 100);
              break;
            case MISMATCH_TYPES.GST_DIFF:
              const gstDiff = randomDecimal(-300, 300, 2);
              if (isIGST) {
                purchaseRecord.igst += gstDiff;
              } else {
                purchaseRecord.cgst += gstDiff / 2;
                purchaseRecord.sgst += gstDiff / 2;
              }
              purchaseRecord.invoice_value = purchaseRecord.taxable_value + purchaseRecord.igst + purchaseRecord.cgst + purchaseRecord.sgst;
              break;
            case MISMATCH_TYPES.DATE_DIFF:
              const dateDiff = randomInt(-3, 3);
              const newDate = new Date(invoiceDate);
              newDate.setDate(newDate.getDate() + dateDiff);
              purchaseRecord.invoice_date = formatDate(newDate);
              break;
            case MISMATCH_TYPES.HSN_DIFF:
              purchaseRecord.hsn_code = randomElement(HSN_CODES.filter(h => h !== hsnCode)) || '9999';
              break;
            case MISMATCH_TYPES.TAX_RATE_DIFF:
              const newRate = randomElement(TAX_RATES.filter(r => r !== taxRate && r > 0)) || 18;
              purchaseRecord.tax_rate = newRate;
              const newGst = calculateGST(taxableValue, newRate, isIGST);
              purchaseRecord = { ...purchaseRecord, ...newGst };
              purchaseRecord.invoice_value = taxableValue + newGst.igst + newGst.cgst + newGst.sgst;
              break;
            case MISMATCH_TYPES.PARTY_NAME_DIFF:
              purchaseRecord.supplier_name = supplier.tradeName + ' (Books Entry)';
              break;
            case MISMATCH_TYPES.PARTIAL_MATCH:
              purchaseRecord.taxable_value = taxableValue + randomDecimal(-50, 50, 2);
              purchaseRecord.supplier_name = supplier.tradeName;
              break;
          }
          
          purchasesBatch.push({
            client_id: clientId,
            financial_year_id: fyId,
            return_period: monthYear,
            invoice_number: purchaseRecord.invoice_number,
            invoice_date: purchaseRecord.invoice_date,
            supplier_gstin: purchaseRecord.supplier_gstin,
            supplier_name: purchaseRecord.supplier_name,
            place_of_supply: purchaseRecord.place_of_supply,
            invoice_type: purchaseRecord.invoice_type,
            taxable_value: purchaseRecord.taxable_value,
            tax_rate: purchaseRecord.tax_rate,
            igst: purchaseRecord.igst,
            cgst: purchaseRecord.cgst,
            sgst: purchaseRecord.sgst,
            cess: 0,
            invoice_value: purchaseRecord.invoice_value,
            itc_eligible: true,
            hsn_code: purchaseRecord.hsn_code,
            description: purchaseRecord.description,
            ledger_name: randomElement(['Purchase Account', 'Office Expenses', 'Computer Expenses', 'Stationery', 'Repairs & Maintenance']),
            expense_category: randomElement(['Direct Expenses', 'Indirect Expenses', 'Admin Expenses', 'Operating Expenses']),
          });
        }
      }
      
      // Add extra purchases only in books (missing in 2B)
      const extraBooksPurchases = 15;
      for (let i = 0; i < extraBooksPurchases; i++) {
        const supplier = randomElement(SUPPLIERS.filter(s => !s.import));
        const isIGST = supplier.state !== '36';
        const taxRate = randomElement([5, 12, 18, 28]);
        const taxableValue = randomDecimal(5000, 50000, 2);
        const gst = calculateGST(taxableValue, taxRate, isIGST);
        
        purchasesBatch.push({
          client_id: clientId,
          financial_year_id: fyId,
          return_period: monthYear,
          invoice_number: generateInvoiceNumber('BPUR', monthYear, i + 1),
          invoice_date: formatDate(getInvoiceDate(monthYear)),
          supplier_gstin: supplier.gstin,
          supplier_name: supplier.name,
          place_of_supply: '36',
          invoice_type: 'B2B',
          taxable_value: taxableValue,
          tax_rate: taxRate,
          ...gst,
          cess: 0,
          invoice_value: taxableValue + gst.igst + gst.cgst + gst.sgst,
          itc_eligible: true,
          hsn_code: randomElement(HSN_CODES),
          description: `Books Only Purchase ${i + 1}`,
          ledger_name: 'Purchase Account',
          expense_category: 'Direct Expenses',
        });
      }
      
      // Batch insert GSTR-2B
      if (gstr2bBatch.length > 0) {
        for (let batch = 0; batch < gstr2bBatch.length; batch += 100) {
          const batchRecords = gstr2bBatch.slice(batch, batch + 100);
          const params = [clientId, fyId, monthYear];
          batchRecords.forEach(r => {
            params.push(r.supplier_gstin, r.supplier_name, r.invoice_number, r.invoice_date,
              r.invoice_value, r.place_of_supply, r.taxable_value, r.tax_rate, r.igst, r.cgst,
              r.sgst, r.cess, r.itc_availability, r.hsn_code, r.description, r.invoice_type);
          });
          
          const placeholders = batchRecords.map((_, idx) => 
            `($1, $2, $3, $${idx * 16 + 4}, $${idx * 16 + 5}, $${idx * 16 + 6}, $${idx * 16 + 7}, $${idx * 16 + 8}, $${idx * 16 + 9}, $${idx * 16 + 10}, $${idx * 16 + 11}, $${idx * 16 + 12}, $${idx * 16 + 13}, $${idx * 16 + 14}, $${idx * 16 + 15}, $${idx * 16 + 16}, $${idx * 16 + 17}, $${idx * 16 + 18}, $${idx * 16 + 19})`
          ).join(',');
          
          await pool.query(`
            INSERT INTO gstr2b_data (client_id, financial_year_id, return_period, supplier_gstin, supplier_name, invoice_number, invoice_date, invoice_value, place_of_supply, taxable_value, tax_rate, igst, cgst, sgst, cess, itc_availability, hsn_code, description, invoice_type)
            VALUES ${placeholders}
          `, params);
        }
        totalGstr2b += gstr2bBatch.length;
      }
      console.log(`      ✅ GSTR-2B: ${gstr2bBatch.length} records`);
      
      // Batch insert Books Purchases
      if (purchasesBatch.length > 0) {
        for (let batch = 0; batch < purchasesBatch.length; batch += 100) {
          const batchRecords = purchasesBatch.slice(batch, batch + 100);
          const params = [clientId, fyId, monthYear];
          batchRecords.forEach(r => {
            params.push(r.invoice_number, r.invoice_date, r.supplier_gstin, r.supplier_name,
              r.place_of_supply, r.invoice_type, r.taxable_value, r.tax_rate, r.igst, r.cgst,
              r.sgst, r.cess, r.invoice_value, r.itc_eligible, r.hsn_code, r.description,
              r.ledger_name, r.expense_category);
          });
          
          const placeholders = batchRecords.map((_, idx) => 
            `($1, $2, $3, $${idx * 18 + 4}, $${idx * 18 + 5}, $${idx * 18 + 6}, $${idx * 18 + 7}, $${idx * 18 + 8}, $${idx * 18 + 9}, $${idx * 18 + 10}, $${idx * 18 + 11}, $${idx * 18 + 12}, $${idx * 18 + 13}, $${idx * 18 + 14}, $${idx * 18 + 15}, $${idx * 18 + 16}, $${idx * 18 + 17}, $${idx * 18 + 18}, $${idx * 18 + 19}, $${idx * 18 + 20}, $${idx * 18 + 21})`
          ).join(',');
          
          await pool.query(`
            INSERT INTO books_purchases (client_id, financial_year_id, return_period, invoice_number, invoice_date, supplier_gstin, supplier_name, place_of_supply, invoice_type, taxable_value, tax_rate, igst, cgst, sgst, cess, invoice_value, itc_eligible, hsn_code, description, ledger_name, expense_category)
            VALUES ${placeholders}
          `, params);
        }
        totalPurchases += purchasesBatch.length;
      }
      console.log(`      ✅ Books Purchases: ${purchasesBatch.length} records`);
      
      // ===== GSTR-3B DATA =====
      const taxPayableIgst = Math.max(0, gstr3bTotals.outward_igst - gstr3bTotals.itc_igst);
      const taxPayableCgst = Math.max(0, gstr3bTotals.outward_cgst - gstr3bTotals.itc_cgst);
      const taxPayableSgst = Math.max(0, gstr3bTotals.outward_sgst - gstr3bTotals.itc_sgst);
      
      await pool.query(`
        INSERT INTO gstr3b_data (
          client_id, financial_year_id, return_period,
          outward_taxable_igst, outward_taxable_cgst, outward_taxable_sgst,
          itc_igst, itc_cgst, itc_sgst,
          itc_net_igst, itc_net_cgst, itc_net_sgst,
          tax_payable_igst, tax_payable_cgst, tax_payable_sgst,
          tax_paid_cash_igst, tax_paid_cash_cgst, tax_paid_cash_sgst,
          filing_status
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)
      `, [
        clientId, fyId, monthYear,
        gstr3bTotals.outward_igst, gstr3bTotals.outward_cgst, gstr3bTotals.outward_sgst,
        gstr3bTotals.itc_igst, gstr3bTotals.itc_cgst, gstr3bTotals.itc_sgst,
        gstr3bTotals.itc_igst, gstr3bTotals.itc_cgst, gstr3bTotals.itc_sgst,
        taxPayableIgst, taxPayableCgst, taxPayableSgst,
        taxPayableIgst, taxPayableCgst, taxPayableSgst,
        'Filed'
      ]);
      totalGstr3b++;
      console.log(`      ✅ GSTR-3B: Filed`);
    }

    // =====================================
    // 7. PRINT SUMMARY
    // =====================================
    console.log('\n\n' + '='.repeat(60));
    console.log('🎉 MASSIVE TEST DATA GENERATION COMPLETED!');
    console.log('='.repeat(60));
    console.log('\n📋 SUMMARY:');
    console.log(`   👤 User: sai@test.com (password: password123)`);
    console.log(`   🏢 Workspace: Sai CA Practice`);
    console.log(`   👥 Client: Comprehensive Test Corporation Pvt Ltd`);
    console.log(`   📋 GSTIN: ${testClient.gstin}`);
    console.log(`   📅 Financial Year: FY ${CONFIG.FINANCIAL_YEAR}`);
    console.log(`   📆 Months: ${CONFIG.MONTHS.length} (Apr 2025 - Feb 2026)`);
    console.log('\n📊 TRANSACTION COUNTS:');
    console.log(`   📤 GSTR-1: ${totalGstr1.toLocaleString()} records`);
    console.log(`   📥 GSTR-2B: ${totalGstr2b.toLocaleString()} records`);
    console.log(`   💰 Books Sales: ${totalSales.toLocaleString()} records`);
    console.log(`   🛒 Books Purchases: ${totalPurchases.toLocaleString()} records`);
    console.log(`   📄 E-Invoice: ${totalEinvoice.toLocaleString()} records`);
    console.log(`   📝 GSTR-3B: ${totalGstr3b} monthly returns`);
    console.log(`\n   📈 TOTAL: ${(totalGstr1 + totalGstr2b + totalSales + totalPurchases + totalEinvoice).toLocaleString()} records`);
    console.log('\n🔍 MISMATCH SCENARIOS COVERED:');
    console.log('   ✅ Exact matches (~45%)');
    console.log('   ⚠️ Value differences (~8%)');
    console.log('   ⚠️ GST amount differences (~5%)');
    console.log('   ⚠️ Date mismatches (~5%)');
    console.log('   ⚠️ HSN code mismatches (~3%)');
    console.log('   ⚠️ Tax rate differences (~4%)');
    console.log('   ⚠️ Party name differences (~3%)');
    console.log('   ⚠️ Invoice type (B2B/B2C) mismatches (~4%)');
    console.log('   ❌ Missing in Books (~8%)');
    console.log('   ❌ Missing in GST (~8%)');
    console.log('   ⚠️ Credit/Debit Note mismatches (~3%)');
    console.log('   ⚠️ Partial matches (80%) (~4%)');
    console.log('\n📦 INVOICE TYPE DISTRIBUTION:');
    console.log('   B2B: ~50%, B2CL: ~10%, B2CS: ~15%');
    console.log('   SEZ: ~8%, Export: ~7%');
    console.log('   Nil Rated: ~5%, Exempted: ~5%');
    console.log('\n' + '='.repeat(60));
    
    await pool.end();
    process.exit(0);
  } catch (error) {
    console.error('\n❌ Error generating test data:', error);
    await pool.end();
    process.exit(1);
  }
}

seedMassiveTestData();

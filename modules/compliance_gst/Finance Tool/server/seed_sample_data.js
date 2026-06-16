const { Pool } = require('pg');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });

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

const pool = new Pool({
  user: 'postgres',
  host: 'localhost',
  database: 'gst_reconciliation',
  password: 'Sai2.0',
  port: 55432,
});

// Helper functions
const randomBetween = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
const randomFloat = (min, max, decimals = 2) => parseFloat((Math.random() * (max - min) + min).toFixed(decimals));
const randomElement = (arr) => arr[Math.floor(Math.random() * arr.length)];
const padZero = (n) => String(n).padStart(2, '0');

// Sample data pools
const vendorNames = [
  'ABC Enterprises Pvt Ltd', 'XYZ Trading Co', 'Reliable Suppliers Ltd', 'Prime Merchants',
  'Global Traders India', 'Metro Distributors', 'National Enterprises', 'City Wholesale',
  'Royal Trading Company', 'Sunrise Industries', 'Silver Star Exports', 'Golden Gate Imports',
  'Diamond Traders', 'Platinum Supplies', 'Sapphire Merchants', 'Ruby Distributors',
];

const customerNames = [
  'Tech Solutions Ltd', 'Creative Minds Inc', 'Smart Systems Pvt Ltd', 'Digital Dynamics',
  'Innovative Ideas Co', 'Future Tech Labs', 'Cloud Computing Services', 'Data Analytics Pro',
  'Software Solutions', 'Web Development Hub', 'Mobile App Factory', 'AI Research Labs',
  'Manufacturing Hub', 'Industrial Suppliers', 'Construction Materials', 'Building Solutions',
];

const hsnCodes = ['8471', '8473', '8517', '9403', '4820', '3926', '8544', '9405', '8443', '8528'];
const gstRates = [5, 12, 18, 28];
const invoiceTypes = ['B2B', 'B2C', 'CDNR', 'CDNUR'];
const placeOfSupply = ['27-Maharashtra', '29-Karnataka', '33-Tamil Nadu', '07-Delhi', '24-Gujarat', '09-Uttar Pradesh'];
const stateCodes = ['27', '29', '33', '07', '24', '09', '32', '23', '22', '36'];

// Generate random GSTIN
const generateGstin = (stateCode) => {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const nums = '0123456789';
  const pan = Array(5).fill().map(() => randomElement(chars.split(''))).join('') +
              Array(4).fill().map(() => randomElement(nums.split(''))).join('') +
              randomElement(chars.split(''));
  return `${stateCode}${pan}1Z${randomElement((chars + nums).split(''))}`;
};

async function seedSampleData() {
  console.log('🌱 Starting sample data generation...\n');

  try {
    await pool.query(`
      ALTER TABLE books_purchases
      ADD COLUMN IF NOT EXISTS ledger_name VARCHAR(255),
      ADD COLUMN IF NOT EXISTS expense_category VARCHAR(255);
    `);

    // Get all clients with financial years
    const clients = await pool.query(`
      SELECT c.id, c.name as client_name, c.gstin as client_gstin, fy.id as fy_id, fy.name as fy_name
      FROM clients c
      INNER JOIN financial_years fy ON fy.client_id = c.id
      ORDER BY c.id, fy.id
    `);

    if (clients.rows.length === 0) {
      console.log('No clients with financial years found. Please create clients first.');
      process.exit(1);
    }

    // Process each client-FY combination
    for (const row of clients.rows) {
      const { id: clientId, client_name: clientName, client_gstin: clientGstin, fy_id: financialYearId, fy_name: fyName } = row;
      console.log(`\n📊 Generating data for: ${clientName} - ${fyName}`);

      // Define months for the financial year (April 2024 to March 2025)
      const fyMonths = [];
      const fyStart = 2024;
      for (let m = 4; m <= 12; m++) {
        // Format: MMYYYY (e.g., 042024 for April 2024)
        fyMonths.push({ year: fyStart, month: m, period: `${padZero(m)}${fyStart}` });
      }
      for (let m = 1; m <= 3; m++) {
        fyMonths.push({ year: fyStart + 1, month: m, period: `${padZero(m)}${fyStart + 1}` });
      }

      // Clear existing data for this client-FY
      console.log('  Clearing existing data...');
      await pool.query('DELETE FROM books_sales WHERE client_id = $1 AND financial_year_id = $2', [clientId, financialYearId]);
      await pool.query('DELETE FROM books_purchases WHERE client_id = $1 AND financial_year_id = $2', [clientId, financialYearId]);
      await pool.query('DELETE FROM gstr1_data WHERE client_id = $1 AND financial_year_id = $2', [clientId, financialYearId]);
      await pool.query('DELETE FROM gstr2b_data WHERE client_id = $1 AND financial_year_id = $2', [clientId, financialYearId]);
      await pool.query('DELETE FROM gstr3b_data WHERE client_id = $1 AND financial_year_id = $2', [clientId, financialYearId]);

      let totalRecords = 0;

      for (const monthData of fyMonths) {
        const { year, month, period } = monthData;
        const transactionsPerType = 100;
        
        // Generate Books Sales data
        const salesRecords = [];
        for (let i = 0; i < transactionsPerType; i++) {
          const taxable = randomFloat(5000, 500000);
          const rate = randomElement(gstRates);
          const taxAmount = (taxable * rate) / 100;
          const isIgst = Math.random() > 0.6;
          const day = randomBetween(1, 28);
          
          salesRecords.push({
            invoice_number: `INV/${year}${padZero(month)}/${String(i + 1).padStart(4, '0')}`,
            invoice_date: `${year}-${padZero(month)}-${padZero(day)}`,
            customer_name: randomElement(customerNames),
            customer_gstin: generateGstin(randomElement(stateCodes)),
            place_of_supply: randomElement(placeOfSupply),
            invoice_value: taxable + taxAmount,
            taxable_value: taxable,
            igst: isIgst ? taxAmount : 0,
            cgst: isIgst ? 0 : taxAmount / 2,
            sgst: isIgst ? 0 : taxAmount / 2,
            cess: Math.random() > 0.9 ? randomFloat(100, 1000) : 0,
            rate: rate,
            hsn_code: randomElement(hsnCodes),
            return_period: period,
            invoice_type: randomElement(invoiceTypes),
            tax_rate: rate,
          });
        }

        // Insert Books Sales
        for (const r of salesRecords) {
          await pool.query(`
            INSERT INTO books_sales (client_id, financial_year_id, invoice_number, invoice_date, customer_name, customer_gstin,
              place_of_supply, invoice_value, taxable_value, igst, cgst, sgst, cess, rate, hsn_code, return_period, invoice_type, tax_rate)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
          `, [clientId, financialYearId, r.invoice_number, r.invoice_date, r.customer_name, r.customer_gstin,
              r.place_of_supply, r.invoice_value, r.taxable_value, r.igst, r.cgst, r.sgst, r.cess, r.rate,
              r.hsn_code, r.return_period, r.invoice_type, r.tax_rate]);
        }
        totalRecords += salesRecords.length;

        // Generate GSTR-1 data (90% match with books sales)
        const gstr1Records = [];
        for (let i = 0; i < transactionsPerType; i++) {
          const matchBooks = Math.random() > 0.1;
          const baseRecord = matchBooks ? salesRecords[i] : null;
          
          const taxable = baseRecord 
            ? baseRecord.taxable_value + (Math.random() > 0.85 ? randomFloat(-500, 500) : 0)
            : randomFloat(5000, 500000);
          const rate = baseRecord ? baseRecord.rate : randomElement(gstRates);
          const taxAmount = (taxable * rate) / 100;
          const isIgst = Math.random() > 0.6;
          const day = randomBetween(1, 28);

          gstr1Records.push({
            invoice_number: baseRecord 
              ? baseRecord.invoice_number 
              : `G1/${year}${padZero(month)}/${String(i + 1).padStart(4, '0')}`,
            invoice_date: baseRecord ? baseRecord.invoice_date : `${year}-${padZero(month)}-${padZero(day)}`,
            receiver_name: baseRecord ? baseRecord.customer_name : randomElement(customerNames),
            receiver_gstin: baseRecord ? baseRecord.customer_gstin : generateGstin(randomElement(stateCodes)),
            supplier_gstin: clientGstin,
            party_gstin: baseRecord ? baseRecord.customer_gstin : generateGstin(randomElement(stateCodes)),
            place_of_supply: baseRecord ? baseRecord.place_of_supply : randomElement(placeOfSupply),
            invoice_value: taxable + taxAmount,
            taxable_value: taxable,
            igst: isIgst ? taxAmount : 0,
            cgst: isIgst ? 0 : taxAmount / 2,
            sgst: isIgst ? 0 : taxAmount / 2,
            cess: Math.random() > 0.9 ? randomFloat(100, 1000) : 0,
            rate: rate,
            return_period: period,
            invoice_type: baseRecord ? baseRecord.invoice_type : randomElement(invoiceTypes),
            tax_rate: rate,
            reverse_charge: 'N',
          });
        }

        // Insert GSTR-1
        for (const r of gstr1Records) {
          await pool.query(`
            INSERT INTO gstr1_data (client_id, financial_year_id, invoice_number, invoice_date, receiver_name, receiver_gstin,
              supplier_gstin, party_gstin, place_of_supply, invoice_value, taxable_value, igst, cgst, sgst, cess, rate,
              return_period, invoice_type, tax_rate, reverse_charge)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20)
          `, [clientId, financialYearId, r.invoice_number, r.invoice_date, r.receiver_name, r.receiver_gstin,
              r.supplier_gstin, r.party_gstin, r.place_of_supply, r.invoice_value, r.taxable_value, r.igst, r.cgst,
              r.sgst, r.cess, r.rate, r.return_period, r.invoice_type, r.tax_rate, r.reverse_charge]);
        }
        totalRecords += gstr1Records.length;

        // Generate Books Purchases data
        const purchaseRecords = [];
        for (let i = 0; i < transactionsPerType; i++) {
          const taxable = randomFloat(2000, 300000);
          const rate = randomElement(gstRates);
          const taxAmount = (taxable * rate) / 100;
          const isIgst = Math.random() > 0.6;
          const day = randomBetween(1, 28);

          purchaseRecords.push({
            invoice_number: `PUR/${year}${padZero(month)}/${String(i + 1).padStart(4, '0')}`,
            invoice_date: `${year}-${padZero(month)}-${padZero(day)}`,
            supplier_name: randomElement(vendorNames),
            supplier_gstin: generateGstin(randomElement(stateCodes)),
            ledger_name: randomElement(['Raw Materials', 'Consumables', 'Office Expenses', 'Freight', 'Utilities']),
            expense_category: randomElement(['Direct Expenses', 'Indirect Expenses', 'Admin', 'IT', 'Logistics']),
            place_of_supply: randomElement(placeOfSupply),
            invoice_value: taxable + taxAmount,
            taxable_value: taxable,
            igst: isIgst ? taxAmount : 0,
            cgst: isIgst ? 0 : taxAmount / 2,
            sgst: isIgst ? 0 : taxAmount / 2,
            cess: Math.random() > 0.9 ? randomFloat(100, 1000) : 0,
            rate: rate,
            hsn_code: randomElement(hsnCodes),
            return_period: period,
            invoice_type: 'B2B',
            tax_rate: rate,
            itc_eligible: Math.random() > 0.05,
          });
        }

        // Insert Books Purchases
        for (const r of purchaseRecords) {
          await pool.query(`
            INSERT INTO books_purchases (client_id, financial_year_id, invoice_number, invoice_date, supplier_name, supplier_gstin,
              ledger_name, expense_category, place_of_supply, invoice_value, taxable_value, igst, cgst, sgst, cess, rate, hsn_code,
              return_period, invoice_type, tax_rate, itc_eligible)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21)
          `, [clientId, financialYearId, r.invoice_number, r.invoice_date, r.supplier_name, r.supplier_gstin,
              r.ledger_name, r.expense_category, r.place_of_supply, r.invoice_value, r.taxable_value, r.igst, r.cgst, r.sgst, r.cess, r.rate,
              r.hsn_code, r.return_period, r.invoice_type, r.tax_rate, r.itc_eligible]);
        }
        totalRecords += purchaseRecords.length;

        // Generate GSTR-2B data (85% match with purchases)
        const gstr2bRecords = [];
        for (let i = 0; i < transactionsPerType; i++) {
          const matchBooks = Math.random() > 0.15;
          const baseRecord = matchBooks ? purchaseRecords[i] : null;

          const taxable = baseRecord 
            ? baseRecord.taxable_value + (Math.random() > 0.9 ? randomFloat(-300, 300) : 0)
            : randomFloat(2000, 300000);
          const rate = baseRecord ? baseRecord.rate : randomElement(gstRates);
          const taxAmount = (taxable * rate) / 100;
          const isIgst = Math.random() > 0.6;
          const day = randomBetween(1, 28);

          gstr2bRecords.push({
            invoice_number: baseRecord 
              ? baseRecord.invoice_number 
              : `2B/${year}${padZero(month)}/${String(i + 1).padStart(4, '0')}`,
            invoice_date: baseRecord ? baseRecord.invoice_date : `${year}-${padZero(month)}-${padZero(day)}`,
            supplier_name: baseRecord ? baseRecord.supplier_name : randomElement(vendorNames),
            supplier_gstin: baseRecord ? baseRecord.supplier_gstin : generateGstin(randomElement(stateCodes)),
            place_of_supply: baseRecord ? baseRecord.place_of_supply : randomElement(placeOfSupply),
            invoice_value: taxable + taxAmount,
            taxable_value: taxable,
            igst: isIgst ? taxAmount : 0,
            cgst: isIgst ? 0 : taxAmount / 2,
            sgst: isIgst ? 0 : taxAmount / 2,
            cess: Math.random() > 0.9 ? randomFloat(100, 1000) : 0,
            return_period: period,
            itc_availability: Math.random() > 0.1 ? 'Y' : 'N',
            reverse_charge: 'N',
          });
        }

        // Insert GSTR-2B
        for (const r of gstr2bRecords) {
          await pool.query(`
            INSERT INTO gstr2b_data (client_id, financial_year_id, invoice_number, invoice_date, supplier_name, supplier_gstin,
              place_of_supply, invoice_value, taxable_value, igst, cgst, sgst, cess, return_period, itc_availability, reverse_charge)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
          `, [clientId, financialYearId, r.invoice_number, r.invoice_date, r.supplier_name, r.supplier_gstin,
              r.place_of_supply, r.invoice_value, r.taxable_value, r.igst, r.cgst, r.sgst, r.cess,
              r.return_period, r.itc_availability, r.reverse_charge]);
        }
        totalRecords += gstr2bRecords.length;

        // Calculate summary values for GSTR-3B
        const totalOutwardIgst = gstr1Records.reduce((s, r) => s + r.igst, 0);
        const totalOutwardCgst = gstr1Records.reduce((s, r) => s + r.cgst, 0);
        const totalOutwardSgst = gstr1Records.reduce((s, r) => s + r.sgst, 0);
        const totalOutwardCess = gstr1Records.reduce((s, r) => s + r.cess, 0);
        
        const eligibleRecords = gstr2bRecords.filter(r => r.itc_availability === 'Y');
        const totalItcIgst = eligibleRecords.reduce((s, r) => s + r.igst, 0);
        const totalItcCgst = eligibleRecords.reduce((s, r) => s + r.cgst, 0);
        const totalItcSgst = eligibleRecords.reduce((s, r) => s + r.sgst, 0);
        const totalItcCess = eligibleRecords.reduce((s, r) => s + r.cess, 0);

        // Insert GSTR-3B
        await pool.query(`
          INSERT INTO gstr3b_data (client_id, financial_year_id, return_period,
            outward_taxable_igst, outward_taxable_cgst, outward_taxable_sgst, outward_taxable_cess,
            itc_igst, itc_cgst, itc_sgst, itc_cess,
            itc_net_igst, itc_net_cgst, itc_net_sgst, itc_net_cess,
            tax_payable_igst, tax_payable_cgst, tax_payable_sgst, tax_payable_cess,
            tax_paid_cash_igst, tax_paid_cash_cgst, tax_paid_cash_sgst, tax_paid_cash_cess,
            filing_status, filing_date)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25)
        `, [
          clientId, financialYearId, period,
          totalOutwardIgst, totalOutwardCgst, totalOutwardSgst, totalOutwardCess,
          totalItcIgst, totalItcCgst, totalItcSgst, totalItcCess,
          totalItcIgst * 0.95, totalItcCgst * 0.95, totalItcSgst * 0.95, totalItcCess * 0.95,
          Math.max(0, totalOutwardIgst - totalItcIgst * 0.9),
          Math.max(0, totalOutwardCgst - totalItcCgst * 0.9),
          Math.max(0, totalOutwardSgst - totalItcSgst * 0.9),
          Math.max(0, totalOutwardCess - totalItcCess * 0.9),
          Math.max(0, (totalOutwardIgst - totalItcIgst * 0.9) * 0.3),
          Math.max(0, (totalOutwardCgst - totalItcCgst * 0.9) * 0.3),
          Math.max(0, (totalOutwardSgst - totalItcSgst * 0.9) * 0.3),
          Math.max(0, (totalOutwardCess - totalItcCess * 0.9) * 0.3),
          Math.random() > 0.1 ? 'Filed' : 'Pending',
          Math.random() > 0.1 ? `${year}-${padZero(month)}-20` : null
        ]);
        totalRecords += 1;

        console.log(`  📅 ${period}: Sales ${salesRecords.length}, GSTR-1 ${gstr1Records.length}, Purchases ${purchaseRecords.length}, 2B ${gstr2bRecords.length}, 3B 1`);
      }

      console.log(`  📈 Total records for ${clientName}: ${totalRecords}`);
    }

    console.log('\n✅ Sample data generation completed successfully!');
    
    const counts = await pool.query(`
      SELECT 
        (SELECT COUNT(*) FROM books_sales) as sales,
        (SELECT COUNT(*) FROM gstr1_data) as gstr1,
        (SELECT COUNT(*) FROM books_purchases) as purchases,
        (SELECT COUNT(*) FROM gstr2b_data) as gstr2b,
        (SELECT COUNT(*) FROM gstr3b_data) as gstr3b
    `);
    
    console.log('\n📊 Final Summary:');
    console.log(`  Books Sales: ${counts.rows[0].sales}`);
    console.log(`  GSTR-1: ${counts.rows[0].gstr1}`);
    console.log(`  Books Purchases: ${counts.rows[0].purchases}`);
    console.log(`  GSTR-2B: ${counts.rows[0].gstr2b}`);
    console.log(`  GSTR-3B: ${counts.rows[0].gstr3b}`);

    process.exit(0);
  } catch (error) {
    console.error('Error:', error.message);
    console.error(error.stack);
    process.exit(1);
  }
}

seedSampleData();

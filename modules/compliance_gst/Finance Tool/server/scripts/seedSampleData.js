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

async function seedSampleData() {
  console.log('🌱 Starting sample data seeding...\n');

  try {
    // =====================================
    // 1. FIRST ADD REQUIRED COLUMNS IF MISSING
    // =====================================
    console.log('📋 Adding required columns if missing...');
    
    // Add return_period and invoice_type to books_sales if not exists
    await pool.query(`
      ALTER TABLE books_sales 
      ADD COLUMN IF NOT EXISTS return_period VARCHAR(10),
      ADD COLUMN IF NOT EXISTS invoice_type VARCHAR(20) DEFAULT 'B2B',
      ADD COLUMN IF NOT EXISTS tax_rate DECIMAL(5,2) DEFAULT 0,
      ADD COLUMN IF NOT EXISTS reverse_charge VARCHAR(10),
      ADD COLUMN IF NOT EXISTS applicable_tax_rate_pct DECIMAL(5,2),
      ADD COLUMN IF NOT EXISTS note_type VARCHAR(20),
      ADD COLUMN IF NOT EXISTS ecommerce_gstin VARCHAR(15),
      ADD COLUMN IF NOT EXISTS other_amount DECIMAL(15,2) DEFAULT 0,
      ADD COLUMN IF NOT EXISTS sales_ledger_name VARCHAR(255),
      ADD COLUMN IF NOT EXISTS vch_type VARCHAR(50),
      ADD COLUMN IF NOT EXISTS voucher_reference VARCHAR(100);
    `);
    
    // Add return_period and invoice_type to books_purchases if not exists
    await pool.query(`
      ALTER TABLE books_purchases 
      ADD COLUMN IF NOT EXISTS return_period VARCHAR(10),
      ADD COLUMN IF NOT EXISTS invoice_type VARCHAR(20) DEFAULT 'B2B',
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
      ADD COLUMN IF NOT EXISTS boe_date DATE,
      ADD COLUMN IF NOT EXISTS boe_number VARCHAR(100);
    `);
    
    // Update gstr1_data to add missing columns
    await pool.query(`
      ALTER TABLE gstr1_data 
      ADD COLUMN IF NOT EXISTS party_gstin VARCHAR(15),
      ADD COLUMN IF NOT EXISTS tax_rate DECIMAL(5,2) DEFAULT 0;
    `);
    
    console.log('✅ Columns added successfully\n');

    // =====================================
    // 2. FIND OR CREATE USER
    // =====================================
    console.log('👤 Finding user sai@test.com...');
    
    let userResult = await pool.query(
      `SELECT id FROM users WHERE email = $1`,
      ['sai@test.com']
    );

    let userId;
    if (userResult.rows.length === 0) {
      console.log('   User not found, creating...');
      const hashedPassword = await bcrypt.hash('password123', 10);
      userResult = await pool.query(
        `INSERT INTO users (email, password, name, phone, is_verified, is_active)
         VALUES ($1, $2, $3, $4, true, true) RETURNING id`,
        ['sai@test.com', hashedPassword, 'Sai Kumar', '8143772362']
      );
      userId = userResult.rows[0].id;
      console.log('✅ User created with ID:', userId);
    } else {
      userId = userResult.rows[0].id;
      console.log('✅ User found with ID:', userId);
    }

    // =====================================
    // 3. CREATE WORKSPACE
    // =====================================
    console.log('\n🏢 Creating workspace...');
    
    // Check if workspace exists
    let workspaceResult = await pool.query(
      `SELECT id FROM workspaces WHERE owner_id = $1 AND name = $2`,
      [userId, 'Sai CA Practice']
    );

    let workspaceId;
    if (workspaceResult.rows.length === 0) {
      workspaceResult = await pool.query(
        `INSERT INTO workspaces (name, description, owner_id)
         VALUES ($1, $2, $3) RETURNING id`,
        ['Sai CA Practice', 'Sample CA Practice for demonstration', userId]
      );
      workspaceId = workspaceResult.rows[0].id;

      // Add user as workspace member
      await pool.query(
        `INSERT INTO workspace_members (workspace_id, user_id, role)
         VALUES ($1, $2, 'owner') ON CONFLICT DO NOTHING`,
        [workspaceId, userId]
      );
      console.log('✅ Workspace created with ID:', workspaceId);
    } else {
      workspaceId = workspaceResult.rows[0].id;
      console.log('✅ Workspace found with ID:', workspaceId);
    }

    // =====================================
    // 4. CREATE SAMPLE CLIENT WITH 3 GSTINs
    // =====================================
    console.log('\n👥 Creating sample clients with 3 GSTINs...');
    
    const clientsData = [
      {
        name: 'ABC Trading Company Pvt Ltd',
        gstin: '36AABCT1234E1Z5',
        trade_name: 'ABC Traders',
        legal_name: 'ABC Trading Company Pvt Ltd',
        address: '123, Industrial Area, Hyderabad',
        state: 'Telangana',
        state_code: '36',
        email: 'accounts@abctrading.com',
        phone: '9876543210',
        registration_type: 'Regular',
      },
      {
        name: 'XYZ Enterprises LLP',
        gstin: '36AABFX5678E2Z3',
        trade_name: 'XYZ Enterprises',
        legal_name: 'XYZ Enterprises LLP',
        address: '456, Commercial Complex, Secunderabad',
        state: 'Telangana',
        state_code: '36',
        email: 'finance@xyzenterprises.com',
        phone: '9876543211',
        registration_type: 'Regular',
      },
      {
        name: 'PQR Industries Ltd',
        gstin: '36AABCP9012E3Z1',
        trade_name: 'PQR Industries',
        legal_name: 'PQR Industries Ltd',
        address: '789, Tech Park, Madhapur',
        state: 'Telangana',
        state_code: '36',
        email: 'tax@pqrindustries.com',
        phone: '9876543212',
        registration_type: 'Regular',
      },
    ];

    const clientIds = [];
    
    for (const client of clientsData) {
      // Check if client exists
      let clientResult = await pool.query(
        `SELECT id FROM clients WHERE workspace_id = $1 AND gstin = $2`,
        [workspaceId, client.gstin]
      );

      if (clientResult.rows.length === 0) {
        clientResult = await pool.query(
          `INSERT INTO clients (workspace_id, name, gstin, trade_name, legal_name, address, state, state_code, email, phone, registration_type)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
          [workspaceId, client.name, client.gstin, client.trade_name, client.legal_name, client.address, client.state, client.state_code, client.email, client.phone, client.registration_type]
        );
        console.log(`✅ Created client: ${client.name} (ID: ${clientResult.rows[0].id})`);
      } else {
        console.log(`✅ Client exists: ${client.name} (ID: ${clientResult.rows[0].id})`);
      }
      clientIds.push(clientResult.rows[0].id);
    }

    // =====================================
    // 5. CREATE FINANCIAL YEAR
    // =====================================
    console.log('\n📅 Creating financial year 2024-25...');
    
    const fyData = {
      year_start: '2024-04-01',
      year_end: '2025-03-31',
      name: 'FY 2024-25',
    };

    const financialYearIds = [];
    
    for (const clientId of clientIds) {
      let fyResult = await pool.query(
        `SELECT id FROM financial_years WHERE client_id = $1 AND name = $2`,
        [clientId, fyData.name]
      );

      if (fyResult.rows.length === 0) {
        fyResult = await pool.query(
          `INSERT INTO financial_years (client_id, year_start, year_end, name, is_active)
           VALUES ($1, $2, $3, $4, true) RETURNING id`,
          [clientId, fyData.year_start, fyData.year_end, fyData.name]
        );
        console.log(`✅ Created FY for client ${clientId}: ID ${fyResult.rows[0].id}`);
      } else {
        console.log(`✅ FY exists for client ${clientId}: ID ${fyResult.rows[0].id}`);
      }
      financialYearIds.push(fyResult.rows[0].id);
    }

    // =====================================
    // 6. ADD SAMPLE DATA FOR 3 MONTHS (OCT, NOV, DEC 2024)
    // =====================================
    const months = ['102024', '112024', '122024']; // October, November, December 2024
    const monthNames = ['October 2024', 'November 2024', 'December 2024'];

    // Sample supplier GSTINs for purchases
    const suppliers = [
      { gstin: '36AABCS1111E1Z1', name: 'Supplier One Traders' },
      { gstin: '36AABCS2222E2Z2', name: 'Supplier Two Enterprises' },
      { gstin: '36AABCS3333E3Z3', name: 'Supplier Three Industries' },
      { gstin: '29AABCS4444E4Z4', name: 'Karnataka Supplier Ltd' },
      { gstin: '27AABCS5555E5Z5', name: 'Maharashtra Vendor Pvt Ltd' },
    ];

    // Sample customer GSTINs for sales
    const customers = [
      { gstin: '36AABCC1111E1Z1', name: 'Customer One Ltd' },
      { gstin: '36AABCC2222E2Z2', name: 'Customer Two Traders' },
      { gstin: '36AABCC3333E3Z3', name: 'Customer Three Pvt Ltd' },
      { gstin: '29AABCC4444E4Z4', name: 'Karnataka Customer Ltd' },
      { gstin: '27AABCC5555E5Z5', name: 'Maharashtra Buyer Pvt Ltd' },
    ];

    console.log('\n📊 Adding GST data for 3 months...\n');

    for (let c = 0; c < clientIds.length; c++) {
      const clientId = clientIds[c];
      const fyId = financialYearIds[c];
      const clientName = clientsData[c].name;

      console.log(`\n📦 Processing ${clientName}...`);

      for (let m = 0; m < months.length; m++) {
        const returnPeriod = months[m];
        const monthName = monthNames[m];
        const monthNum = parseInt(returnPeriod.substring(0, 2));
        const year = parseInt(returnPeriod.substring(2));

        console.log(`   📅 Adding data for ${monthName}...`);

        // Clear existing data for this period
        await pool.query(`DELETE FROM gstr1_data WHERE client_id = $1 AND return_period = $2`, [clientId, returnPeriod]);
        await pool.query(`DELETE FROM gstr2b_data WHERE client_id = $1 AND return_period = $2`, [clientId, returnPeriod]);
        await pool.query(`DELETE FROM books_sales WHERE client_id = $1 AND return_period = $2`, [clientId, returnPeriod]);
        await pool.query(`DELETE FROM books_purchases WHERE client_id = $1 AND return_period = $2`, [clientId, returnPeriod]);
        await pool.query(`DELETE FROM gstr3b_data WHERE client_id = $1 AND return_period = $2`, [clientId, returnPeriod]);

        // =====================================
        // 6.1 GSTR-1 Data (Outward Supplies)
        // =====================================
        const gstr1Invoices = [];
        const numSalesInvoices = 8 + c * 2; // Different count for each client

        for (let i = 1; i <= numSalesInvoices; i++) {
          const customer = customers[i % customers.length];
          const isIGST = customer.gstin.substring(0, 2) !== '36';
          const invoiceDate = new Date(year, monthNum - 1, Math.min(i * 3, 28));
          const taxableValue = 10000 + (i * 1000) + (c * 5000);
          const taxRate = 18;
          const taxAmount = taxableValue * taxRate / 100;

          const invoice = {
            invoice_number: `INV/${monthNum}${year}/${String(i).padStart(4, '0')}`,
            invoice_date: invoiceDate.toISOString().split('T')[0],
            receiver_gstin: customer.gstin,
            receiver_name: customer.name,
            party_gstin: customer.gstin,
            place_of_supply: isIGST ? customer.gstin.substring(0, 2) : '36',
            invoice_type: 'B2B',
            taxable_value: taxableValue,
            tax_rate: taxRate,
            igst: isIGST ? taxAmount : 0,
            cgst: isIGST ? 0 : taxAmount / 2,
            sgst: isIGST ? 0 : taxAmount / 2,
            cess: 0,
            invoice_value: taxableValue + taxAmount,
          };

          gstr1Invoices.push(invoice);

          await pool.query(
            `INSERT INTO gstr1_data (
              client_id, financial_year_id, return_period, invoice_type,
              receiver_gstin, receiver_name, party_gstin, invoice_number, invoice_date,
              invoice_value, place_of_supply, taxable_value, tax_rate,
              igst, cgst, sgst, cess
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)`,
            [clientId, fyId, returnPeriod, invoice.invoice_type,
             invoice.receiver_gstin, invoice.receiver_name, invoice.party_gstin,
             invoice.invoice_number, invoice.invoice_date, invoice.invoice_value,
             invoice.place_of_supply, invoice.taxable_value, invoice.tax_rate,
             invoice.igst, invoice.cgst, invoice.sgst, invoice.cess]
          );
        }
        console.log(`      ✅ GSTR-1: ${numSalesInvoices} invoices`);

        // =====================================
        // 6.2 Books Sales Data (with some differences)
        // =====================================
        for (let i = 0; i < gstr1Invoices.length; i++) {
          const gstr1Inv = gstr1Invoices[i];
          let salesInv = { ...gstr1Inv };

          // Create some mismatches for testing reconciliation
          if (i === 2) {
            // Value mismatch
            salesInv.taxable_value = gstr1Inv.taxable_value + 500;
            salesInv.invoice_value = salesInv.taxable_value * 1.18;
          } else if (i === 4) {
            // Skip this invoice - will appear as "Missing in Books"
            continue;
          }

          await pool.query(
            `INSERT INTO books_sales (
              client_id, financial_year_id, return_period, invoice_type,
              customer_gstin, customer_name, invoice_number, invoice_date,
              invoice_value, place_of_supply, taxable_value, tax_rate,
              igst, cgst, sgst, cess
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
            [clientId, fyId, returnPeriod, salesInv.invoice_type,
             salesInv.receiver_gstin, salesInv.receiver_name,
             salesInv.invoice_number, salesInv.invoice_date, salesInv.invoice_value,
             salesInv.place_of_supply, salesInv.taxable_value, salesInv.tax_rate,
             salesInv.igst, salesInv.cgst, salesInv.sgst, salesInv.cess]
          );
        }

        // Add some invoices only in Books (missing in GSTR-1)
        const extraBooksSales = {
          invoice_number: `INV/${monthNum}${year}/BOOK`,
          invoice_date: new Date(year, monthNum - 1, 15).toISOString().split('T')[0],
          customer_gstin: customers[0].gstin,
          customer_name: customers[0].name,
          place_of_supply: '36',
          invoice_type: 'B2B',
          taxable_value: 25000,
          tax_rate: 18,
          igst: 0,
          cgst: 2250,
          sgst: 2250,
          cess: 0,
          invoice_value: 29500,
        };

        await pool.query(
          `INSERT INTO books_sales (
            client_id, financial_year_id, return_period, invoice_type,
            customer_gstin, customer_name, invoice_number, invoice_date,
            invoice_value, place_of_supply, taxable_value, tax_rate,
            igst, cgst, sgst, cess
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
          [clientId, fyId, returnPeriod, extraBooksSales.invoice_type,
           extraBooksSales.customer_gstin, extraBooksSales.customer_name,
           extraBooksSales.invoice_number, extraBooksSales.invoice_date, extraBooksSales.invoice_value,
           extraBooksSales.place_of_supply, extraBooksSales.taxable_value, extraBooksSales.tax_rate,
           extraBooksSales.igst, extraBooksSales.cgst, extraBooksSales.sgst, extraBooksSales.cess]
        );
        console.log(`      ✅ Books Sales: ${numSalesInvoices - 1 + 1} invoices (with mismatches)`);

        // =====================================
        // 6.3 GSTR-2B Data (Inward Supplies)
        // =====================================
        const gstr2bInvoices = [];
        const numPurchaseInvoices = 6 + c * 2;

        for (let i = 1; i <= numPurchaseInvoices; i++) {
          const supplier = suppliers[i % suppliers.length];
          const isIGST = supplier.gstin.substring(0, 2) !== '36';
          const invoiceDate = new Date(year, monthNum - 1, Math.min(i * 4, 28));
          const taxableValue = 15000 + (i * 2000) + (c * 3000);
          const taxRate = 18;
          const taxAmount = taxableValue * taxRate / 100;

          const invoice = {
            invoice_number: `SUP/${monthNum}${year}/${String(i).padStart(4, '0')}`,
            invoice_date: invoiceDate.toISOString().split('T')[0],
            supplier_gstin: supplier.gstin,
            supplier_name: supplier.name,
            place_of_supply: '36',
            invoice_type: 'B2B',
            taxable_value: taxableValue,
            igst: isIGST ? taxAmount : 0,
            cgst: isIGST ? 0 : taxAmount / 2,
            sgst: isIGST ? 0 : taxAmount / 2,
            cess: 0,
            invoice_value: taxableValue + taxAmount,
            itc_availability: 'Y',
          };

          gstr2bInvoices.push(invoice);

          await pool.query(
            `INSERT INTO gstr2b_data (
              client_id, financial_year_id, return_period,
              supplier_gstin, supplier_name, invoice_number, invoice_date,
              invoice_value, place_of_supply, taxable_value,
              igst, cgst, sgst, cess, itc_availability
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
            [clientId, fyId, returnPeriod,
             invoice.supplier_gstin, invoice.supplier_name,
             invoice.invoice_number, invoice.invoice_date, invoice.invoice_value,
             invoice.place_of_supply, invoice.taxable_value,
             invoice.igst, invoice.cgst, invoice.sgst, invoice.cess, invoice.itc_availability]
          );
        }
        console.log(`      ✅ GSTR-2B: ${numPurchaseInvoices} invoices`);

        // =====================================
        // 6.4 Books Purchases Data (with some differences)
        // =====================================
        for (let i = 0; i < gstr2bInvoices.length; i++) {
          const gstr2bInv = gstr2bInvoices[i];
          let purchaseInv = { ...gstr2bInv };
          purchaseInv.ledger_name = purchaseInv.ledger_name || 'Purchases';
          purchaseInv.expense_category = purchaseInv.expense_category || 'Direct Expenses';

          // Create some mismatches
          if (i === 1) {
            // Value mismatch
            purchaseInv.taxable_value = gstr2bInv.taxable_value - 300;
            purchaseInv.invoice_value = purchaseInv.taxable_value * 1.18;
          } else if (i === 3) {
            // Skip - will appear as "In 2B but not in Books"
            continue;
          }

          await pool.query(
            `INSERT INTO books_purchases (
              client_id, financial_year_id, return_period, invoice_type,
              supplier_gstin, supplier_name, ledger_name, expense_category,
              invoice_number, invoice_date, invoice_value, place_of_supply, taxable_value, tax_rate,
              igst, cgst, sgst, cess, itc_eligible
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)`,
            [clientId, fyId, returnPeriod, purchaseInv.invoice_type,
             purchaseInv.supplier_gstin, purchaseInv.supplier_name,
             purchaseInv.ledger_name, purchaseInv.expense_category,
             purchaseInv.invoice_number, purchaseInv.invoice_date, purchaseInv.invoice_value,
             purchaseInv.place_of_supply, purchaseInv.taxable_value, 18,
             purchaseInv.igst, purchaseInv.cgst, purchaseInv.sgst, purchaseInv.cess, true]
          );
        }

        // Add invoice only in Books (not in 2B)
        const extraBooksPurchase = {
          invoice_number: `SUP/${monthNum}${year}/BOOK`,
          invoice_date: new Date(year, monthNum - 1, 20).toISOString().split('T')[0],
          supplier_gstin: suppliers[0].gstin,
          supplier_name: suppliers[0].name,
          ledger_name: 'Office Expenses',
          expense_category: 'Admin',
          place_of_supply: '36',
          invoice_type: 'B2B',
          taxable_value: 18000,
          igst: 0,
          cgst: 1620,
          sgst: 1620,
          cess: 0,
          invoice_value: 21240,
        };

        await pool.query(
          `INSERT INTO books_purchases (
            client_id, financial_year_id, return_period, invoice_type,
            supplier_gstin, supplier_name, ledger_name, expense_category,
            invoice_number, invoice_date, invoice_value, place_of_supply, taxable_value, tax_rate,
            igst, cgst, sgst, cess, itc_eligible
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)`,
          [clientId, fyId, returnPeriod, extraBooksPurchase.invoice_type,
           extraBooksPurchase.supplier_gstin, extraBooksPurchase.supplier_name,
           extraBooksPurchase.ledger_name, extraBooksPurchase.expense_category,
           extraBooksPurchase.invoice_number, extraBooksPurchase.invoice_date, extraBooksPurchase.invoice_value,
           extraBooksPurchase.place_of_supply, extraBooksPurchase.taxable_value, 18,
           extraBooksPurchase.igst, extraBooksPurchase.cgst, extraBooksPurchase.sgst, extraBooksPurchase.cess, true]
        );
        console.log(`      ✅ Books Purchases: ${numPurchaseInvoices - 1 + 1} invoices (with mismatches)`);

        // =====================================
        // 6.5 GSTR-3B Data (Monthly Return Summary)
        // =====================================
        // Calculate totals from the data
        const totalOutwardTaxable = gstr1Invoices.reduce((sum, inv) => sum + inv.taxable_value, 0);
        const totalOutwardIGST = gstr1Invoices.reduce((sum, inv) => sum + inv.igst, 0);
        const totalOutwardCGST = gstr1Invoices.reduce((sum, inv) => sum + inv.cgst, 0);
        const totalOutwardSGST = gstr1Invoices.reduce((sum, inv) => sum + inv.sgst, 0);

        const totalITCIGST = gstr2bInvoices.reduce((sum, inv) => sum + inv.igst, 0);
        const totalITCCGST = gstr2bInvoices.reduce((sum, inv) => sum + inv.cgst, 0);
        const totalITCSGST = gstr2bInvoices.reduce((sum, inv) => sum + inv.sgst, 0);

        await pool.query(
          `INSERT INTO gstr3b_data (
            client_id, financial_year_id, return_period,
            outward_taxable_igst, outward_taxable_cgst, outward_taxable_sgst,
            itc_igst, itc_cgst, itc_sgst,
            itc_net_igst, itc_net_cgst, itc_net_sgst,
            tax_payable_igst, tax_payable_cgst, tax_payable_sgst,
            tax_paid_cash_igst, tax_paid_cash_cgst, tax_paid_cash_sgst, 
            filing_status
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)`,
          [clientId, fyId, returnPeriod,
           totalOutwardIGST, totalOutwardCGST, totalOutwardSGST,
           totalITCIGST, totalITCCGST, totalITCSGST,
           totalITCIGST, totalITCCGST, totalITCSGST,
           Math.max(0, totalOutwardIGST - totalITCIGST),
           Math.max(0, totalOutwardCGST - totalITCCGST),
           Math.max(0, totalOutwardSGST - totalITCSGST),
           Math.max(0, totalOutwardIGST - totalITCIGST),
           Math.max(0, totalOutwardCGST - totalITCCGST),
           Math.max(0, totalOutwardSGST - totalITCSGST),
           'Filed']
        );
        console.log(`      ✅ GSTR-3B: Filed`);
      }
    }

    console.log('\n\n🎉 Sample data seeding completed successfully!');
    console.log('\n📋 SUMMARY:');
    console.log('   👤 User: sai@test.com (password: password123)');
    console.log('   🏢 Workspace: Sai CA Practice');
    console.log('   👥 Clients: 3 (ABC Trading, XYZ Enterprises, PQR Industries)');
    console.log('   📅 Months: October, November, December 2024');
    console.log('   📊 Data includes:');
    console.log('      - GSTR-1 (Outward supplies)');
    console.log('      - GSTR-2B (Inward supplies)');
    console.log('      - Books Sales');
    console.log('      - Books Purchases');
    console.log('      - GSTR-3B (Monthly returns)');
    console.log('   ⚠️ Intentional mismatches created for reconciliation testing');
    
    await pool.end();
    process.exit(0);
  } catch (error) {
    console.error('\n❌ Error seeding sample data:', error);
    await pool.end();
    process.exit(1);
  }
}

seedSampleData();

const pool = require('../config/database');

async function initializeDatabase() {
  console.log('🚀 Starting database initialization...');
  
  try {
    // Create users table
    await pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        email VARCHAR(255) UNIQUE NOT NULL,
        password VARCHAR(255),
        name VARCHAR(255),
        google_id VARCHAR(255),
        avatar VARCHAR(500),
        phone VARCHAR(20),
        is_verified BOOLEAN DEFAULT false,
        is_active BOOLEAN DEFAULT true,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    console.log('✅ Users table created');

    // Create workspaces table
    await pool.query(`
      CREATE TABLE IF NOT EXISTS workspaces (
        id SERIAL PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        description TEXT,
        owner_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    console.log('✅ Workspaces table created');

    // Create workspace_members table
    await pool.query(`
      CREATE TABLE IF NOT EXISTS workspace_members (
        id SERIAL PRIMARY KEY,
        workspace_id INTEGER REFERENCES workspaces(id) ON DELETE CASCADE,
        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        role VARCHAR(50) DEFAULT 'member',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(workspace_id, user_id)
      );
    `);
    console.log('✅ Workspace members table created');

    // Create clients table
    await pool.query(`
      CREATE TABLE IF NOT EXISTS clients (
        id SERIAL PRIMARY KEY,
        workspace_id INTEGER REFERENCES workspaces(id) ON DELETE CASCADE,
        name VARCHAR(255) NOT NULL,
        gstin VARCHAR(15),
        trade_name VARCHAR(255),
        legal_name VARCHAR(255),
        address TEXT,
        state VARCHAR(100),
        state_code VARCHAR(2),
        pin_code VARCHAR(6),
        email VARCHAR(255),
        phone VARCHAR(20),
        registration_type VARCHAR(50),
        is_active BOOLEAN DEFAULT true,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    console.log('✅ Clients table created');

    // Create OTP table for password reset
    await pool.query(`
      CREATE TABLE IF NOT EXISTS otp_codes (
        id SERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        email VARCHAR(255) NOT NULL,
        otp VARCHAR(6) NOT NULL,
        purpose VARCHAR(50) DEFAULT 'password_reset',
        expires_at TIMESTAMP NOT NULL,
        is_used BOOLEAN DEFAULT false,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    console.log('✅ OTP codes table created');

    // Create sessions table
    await pool.query(`
      CREATE TABLE IF NOT EXISTS user_sessions (
        id SERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        token TEXT NOT NULL,
        device_info TEXT,
        ip_address VARCHAR(50),
        expires_at TIMESTAMP NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    console.log('✅ User sessions table created');

    // Create financial_years table
    await pool.query(`
      CREATE TABLE IF NOT EXISTS financial_years (
        id SERIAL PRIMARY KEY,
        client_id INTEGER REFERENCES clients(id) ON DELETE CASCADE,
        year_start DATE NOT NULL,
        year_end DATE NOT NULL,
        name VARCHAR(50) NOT NULL,
        is_active BOOLEAN DEFAULT true,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    console.log('✅ Financial years table created');

    // Create GSTR-1 data table
    await pool.query(`
      CREATE TABLE IF NOT EXISTS gstr1_data (
        id SERIAL PRIMARY KEY,
        client_id INTEGER REFERENCES clients(id) ON DELETE CASCADE,
        financial_year_id INTEGER REFERENCES financial_years(id),
        return_period VARCHAR(10),
        invoice_type VARCHAR(20),
        supplier_gstin VARCHAR(15),
        receiver_gstin VARCHAR(15),
        receiver_name VARCHAR(255),
        invoice_number VARCHAR(100),
        invoice_date DATE,
        invoice_value DECIMAL(15, 2),
        place_of_supply VARCHAR(100),
        reverse_charge VARCHAR(1),
        taxable_value DECIMAL(15, 2),
        igst DECIMAL(15, 2) DEFAULT 0,
        cgst DECIMAL(15, 2) DEFAULT 0,
        sgst DECIMAL(15, 2) DEFAULT 0,
        cess DECIMAL(15, 2) DEFAULT 0,
        rate DECIMAL(5, 2),
        filing_date DATE,
        arn VARCHAR(50),
        raw_data JSONB,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    console.log('✅ GSTR-1 data table created');

    // Create GSTR-2B data table
    await pool.query(`
      CREATE TABLE IF NOT EXISTS gstr2b_data (
        id SERIAL PRIMARY KEY,
        client_id INTEGER REFERENCES clients(id) ON DELETE CASCADE,
        financial_year_id INTEGER REFERENCES financial_years(id),
        return_period VARCHAR(10),
        generated_date DATE,
        supplier_gstin VARCHAR(15),
        supplier_name VARCHAR(255),
        invoice_number VARCHAR(100),
        invoice_date DATE,
        invoice_value DECIMAL(15, 2),
        place_of_supply VARCHAR(100),
        reverse_charge VARCHAR(1),
        taxable_value DECIMAL(15, 2),
        igst DECIMAL(15, 2) DEFAULT 0,
        cgst DECIMAL(15, 2) DEFAULT 0,
        sgst DECIMAL(15, 2) DEFAULT 0,
        cess DECIMAL(15, 2) DEFAULT 0,
        itc_availability VARCHAR(20),
        reason VARCHAR(255),
        raw_data JSONB,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    console.log('✅ GSTR-2B data table created');

    // Create E-Invoice data table
    await pool.query(`
      CREATE TABLE IF NOT EXISTS e_invoice_data (
        id SERIAL PRIMARY KEY,
        client_id INTEGER REFERENCES clients(id) ON DELETE CASCADE,
        financial_year_id INTEGER REFERENCES financial_years(id),
        return_period VARCHAR(10),
        document_type VARCHAR(20),
        receiver_gstin VARCHAR(15),
        receiver_name VARCHAR(255),
        invoice_number VARCHAR(100),
        invoice_date DATE,
        invoice_value DECIMAL(15, 2),
        place_of_supply VARCHAR(100),
        reverse_charge VARCHAR(1),
        applicable_tax_rate_pct DECIMAL(5, 2),
        invoice_type VARCHAR(50),
        ecommerce_gstin VARCHAR(15),
        rate DECIMAL(5, 2),
        taxable_value DECIMAL(15, 2),
        igst DECIMAL(15, 2) DEFAULT 0,
        cgst DECIMAL(15, 2) DEFAULT 0,
        sgst DECIMAL(15, 2) DEFAULT 0,
        cess DECIMAL(15, 2) DEFAULT 0,
        note_number VARCHAR(100),
        note_date DATE,
        note_type VARCHAR(20),
        note_supply_type VARCHAR(50),
        ur_type VARCHAR(50),
        export_type VARCHAR(50),
        port_code VARCHAR(20),
        shipping_bill_number VARCHAR(50),
        shipping_bill_date DATE,
        irn VARCHAR(100),
        irn_date DATE,
        einvoice_status VARCHAR(50),
        gstr1_autopop_date DATE,
        gstr1_autopop_status VARCHAR(100),
        gstr1_autopop_error TEXT,
        raw_data JSONB,
        gstin_id INTEGER REFERENCES client_gstins(id),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    console.log('✅ E-invoice data table created');

    // Create books sales data table
    await pool.query(`
      CREATE TABLE IF NOT EXISTS books_sales (
        id SERIAL PRIMARY KEY,
        client_id INTEGER REFERENCES clients(id) ON DELETE CASCADE,
        financial_year_id INTEGER REFERENCES financial_years(id),
        return_period VARCHAR(10),
        invoice_number VARCHAR(100),
        invoice_date DATE,
        book_date DATE,
        customer_name VARCHAR(255),
        customer_gstin VARCHAR(15),
        place_of_supply VARCHAR(100),
        reverse_charge VARCHAR(10),
        applicable_tax_rate_pct DECIMAL(5, 2),
        invoice_type VARCHAR(50),
        note_type VARCHAR(20),
        ecommerce_gstin VARCHAR(15),
        other_amount DECIMAL(15, 2) DEFAULT 0,
        sales_ledger_name VARCHAR(255),
        vch_type VARCHAR(50),
        voucher_reference VARCHAR(100),
        invoice_value DECIMAL(15, 2),
        taxable_value DECIMAL(15, 2),
        igst DECIMAL(15, 2) DEFAULT 0,
        cgst DECIMAL(15, 2) DEFAULT 0,
        sgst DECIMAL(15, 2) DEFAULT 0,
        cess DECIMAL(15, 2) DEFAULT 0,
        rate DECIMAL(5, 2),
        hsn_code VARCHAR(10),
        description TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    console.log('✅ Books sales table created');

    // Create books purchases data table
    await pool.query(`
      CREATE TABLE IF NOT EXISTS books_purchases (
        id SERIAL PRIMARY KEY,
        client_id INTEGER REFERENCES clients(id) ON DELETE CASCADE,
        financial_year_id INTEGER REFERENCES financial_years(id),
        return_period VARCHAR(10),
        invoice_number VARCHAR(100),
        invoice_date DATE,
        supplier_name VARCHAR(255),
        supplier_gstin VARCHAR(15),
        book_voucher_number VARCHAR(100),
        book_voucher_date DATE,
        voucher_type VARCHAR(50),
        ledger_name VARCHAR(255),
        expense_category VARCHAR(255),
        place_of_supply VARCHAR(100),
        reverse_charge VARCHAR(10),
        applicable_tax_rate_pct DECIMAL(5, 2),
        note_type VARCHAR(20),
        other_amount DECIMAL(15, 2) DEFAULT 0,
        boe_date DATE,
        boe_number VARCHAR(100),
        invoice_value DECIMAL(15, 2),
        taxable_value DECIMAL(15, 2),
        igst DECIMAL(15, 2) DEFAULT 0,
        cgst DECIMAL(15, 2) DEFAULT 0,
        sgst DECIMAL(15, 2) DEFAULT 0,
        cess DECIMAL(15, 2) DEFAULT 0,
        rate DECIMAL(5, 2),
        hsn_code VARCHAR(10),
        description TEXT,
        itc_eligible BOOLEAN DEFAULT true,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    console.log('✅ Books purchases table created');

    console.log('\n🎉 Database initialization completed successfully!');
    process.exit(0);
  } catch (error) {
    console.error('❌ Database initialization failed:', error);
    process.exit(1);
  }
}

initializeDatabase();

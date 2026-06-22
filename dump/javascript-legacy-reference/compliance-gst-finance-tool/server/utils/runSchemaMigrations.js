const pool = require('../config/database');

const MIGRATIONS = [
  {
    id: '20260506_gst_import_and_access_hardening',
    statements: [
      `CREATE TABLE IF NOT EXISTS schema_migrations (
         id VARCHAR(128) PRIMARY KEY,
         executed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
       )`,
      `ALTER TABLE IF EXISTS gstr1_data ADD COLUMN IF NOT EXISTS party_gstin VARCHAR(15)`,
      `ALTER TABLE IF EXISTS gstr1_data ADD COLUMN IF NOT EXISTS gstin_id INTEGER REFERENCES client_gstins(id)`,
      `ALTER TABLE IF EXISTS gstr1_data ADD COLUMN IF NOT EXISTS fingerprint VARCHAR(64)`,
      `ALTER TABLE IF EXISTS gstr2b_data ADD COLUMN IF NOT EXISTS gstin_id INTEGER REFERENCES client_gstins(id)`,
      `ALTER TABLE IF EXISTS gstr2b_data ADD COLUMN IF NOT EXISTS fingerprint VARCHAR(64)`,
      `ALTER TABLE IF EXISTS books_sales ADD COLUMN IF NOT EXISTS gstin_id INTEGER REFERENCES client_gstins(id)`,
      `ALTER TABLE IF EXISTS books_sales ADD COLUMN IF NOT EXISTS fingerprint VARCHAR(64)`,
      `ALTER TABLE IF EXISTS books_purchases ADD COLUMN IF NOT EXISTS gstin_id INTEGER REFERENCES client_gstins(id)`,
      `ALTER TABLE IF EXISTS books_purchases ADD COLUMN IF NOT EXISTS fingerprint VARCHAR(64)`,
      `DO $$
       BEGIN
         IF to_regclass('public.gstr1_data') IS NOT NULL THEN
           EXECUTE 'CREATE INDEX IF NOT EXISTS idx_gstr1_period_date ON gstr1_data (return_period)';
           EXECUTE 'CREATE UNIQUE INDEX IF NOT EXISTS uniq_gstr1_import_fingerprint ON gstr1_data (client_id, financial_year_id, return_period, fingerprint) WHERE fingerprint IS NOT NULL';
         END IF;
       END $$`,
      `DO $$
       BEGIN
         IF to_regclass('public.gstr2b_data') IS NOT NULL THEN
           EXECUTE 'CREATE INDEX IF NOT EXISTS idx_gstr2b_period_date ON gstr2b_data (return_period)';
           EXECUTE 'CREATE UNIQUE INDEX IF NOT EXISTS uniq_gstr2b_import_fingerprint ON gstr2b_data (client_id, financial_year_id, return_period, fingerprint) WHERE fingerprint IS NOT NULL';
         END IF;
       END $$`,
      `DO $$
       BEGIN
         IF to_regclass('public.books_sales') IS NOT NULL THEN
           EXECUTE 'CREATE INDEX IF NOT EXISTS idx_books_sales_date_filter ON books_sales (COALESCE(book_date, invoice_date), return_period)';
           EXECUTE 'CREATE UNIQUE INDEX IF NOT EXISTS uniq_books_sales_import_fingerprint ON books_sales (client_id, financial_year_id, return_period, fingerprint) WHERE fingerprint IS NOT NULL';
         END IF;
       END $$`,
      `DO $$
       BEGIN
         IF to_regclass('public.books_purchases') IS NOT NULL THEN
           EXECUTE 'CREATE INDEX IF NOT EXISTS idx_books_purchases_date_filter ON books_purchases (COALESCE(book_voucher_date, invoice_date), return_period)';
           EXECUTE 'CREATE UNIQUE INDEX IF NOT EXISTS uniq_books_purchases_import_fingerprint ON books_purchases (client_id, financial_year_id, return_period, fingerprint) WHERE fingerprint IS NOT NULL';
         END IF;
       END $$`,
    ],
  },
  {
    id: '20260506_gst_column_backfill_phase2',
    statements: [
      `ALTER TABLE IF EXISTS gstr1_data ADD COLUMN IF NOT EXISTS filing_date DATE`,
      `ALTER TABLE IF EXISTS gstr1_data ADD COLUMN IF NOT EXISTS arn VARCHAR(50)`,
      `ALTER TABLE IF EXISTS gstr2b_data ADD COLUMN IF NOT EXISTS generated_date DATE`,
      `ALTER TABLE IF EXISTS gstr2b_data ADD COLUMN IF NOT EXISTS document_type VARCHAR(20)`,
      `ALTER TABLE IF EXISTS gstr2b_data ADD COLUMN IF NOT EXISTS is_rejected BOOLEAN DEFAULT false`,
      `ALTER TABLE IF EXISTS gstr2b_data ADD COLUMN IF NOT EXISTS trade_name VARCHAR(255)`,
      `ALTER TABLE IF EXISTS gstr2b_data ADD COLUMN IF NOT EXISTS supplier_filing_period VARCHAR(20)`,
      `ALTER TABLE IF EXISTS gstr2b_data ADD COLUMN IF NOT EXISTS supplier_filing_date DATE`,
      `ALTER TABLE IF EXISTS gstr2b_data ADD COLUMN IF NOT EXISTS irn VARCHAR(100)`,
      `ALTER TABLE IF EXISTS gstr2b_data ADD COLUMN IF NOT EXISTS irn_date DATE`,
      `ALTER TABLE IF EXISTS gstr2b_data ADD COLUMN IF NOT EXISTS source_type VARCHAR(50)`,
      `ALTER TABLE IF EXISTS gstr2b_data ADD COLUMN IF NOT EXISTS ims_status VARCHAR(50)`,
      `ALTER TABLE IF EXISTS gstr2b_data ADD COLUMN IF NOT EXISTS note_type VARCHAR(20)`,
      `ALTER TABLE IF EXISTS gstr2b_data ADD COLUMN IF NOT EXISTS note_number VARCHAR(100)`,
      `ALTER TABLE IF EXISTS gstr2b_data ADD COLUMN IF NOT EXISTS note_date DATE`,
      `ALTER TABLE IF EXISTS gstr2b_data ADD COLUMN IF NOT EXISTS original_invoice_number VARCHAR(100)`,
      `ALTER TABLE IF EXISTS gstr2b_data ADD COLUMN IF NOT EXISTS original_invoice_date DATE`,
      `ALTER TABLE IF EXISTS gstr2b_data ADD COLUMN IF NOT EXISTS port_code VARCHAR(20)`,
      `ALTER TABLE IF EXISTS gstr2b_data ADD COLUMN IF NOT EXISTS boe_number VARCHAR(100)`,
      `ALTER TABLE IF EXISTS gstr2b_data ADD COLUMN IF NOT EXISTS boe_date DATE`,
      `ALTER TABLE IF EXISTS gstr2b_data ADD COLUMN IF NOT EXISTS isd_doc_number VARCHAR(100)`,
      `ALTER TABLE IF EXISTS gstr2b_data ADD COLUMN IF NOT EXISTS isd_doc_date DATE`,
      `ALTER TABLE IF EXISTS gstr2b_data ADD COLUMN IF NOT EXISTS isd_doc_type VARCHAR(50)`,
      `ALTER TABLE IF EXISTS books_sales ADD COLUMN IF NOT EXISTS reverse_charge VARCHAR(10)`,
      `ALTER TABLE IF EXISTS books_sales ADD COLUMN IF NOT EXISTS applicable_tax_rate_pct DECIMAL(5, 2)`,
      `ALTER TABLE IF EXISTS books_sales ADD COLUMN IF NOT EXISTS invoice_type VARCHAR(50)`,
      `ALTER TABLE IF EXISTS books_sales ADD COLUMN IF NOT EXISTS book_date DATE`,
      `ALTER TABLE IF EXISTS books_sales ADD COLUMN IF NOT EXISTS return_period VARCHAR(10)`,
      `ALTER TABLE IF EXISTS books_sales ADD COLUMN IF NOT EXISTS note_type VARCHAR(20)`,
      `ALTER TABLE IF EXISTS books_sales ADD COLUMN IF NOT EXISTS ecommerce_gstin VARCHAR(15)`,
      `ALTER TABLE IF EXISTS books_sales ADD COLUMN IF NOT EXISTS other_amount DECIMAL(15, 2) DEFAULT 0`,
      `ALTER TABLE IF EXISTS books_sales ADD COLUMN IF NOT EXISTS sales_ledger_name VARCHAR(255)`,
      `ALTER TABLE IF EXISTS books_sales ADD COLUMN IF NOT EXISTS vch_type VARCHAR(50)`,
      `ALTER TABLE IF EXISTS books_sales ADD COLUMN IF NOT EXISTS voucher_reference VARCHAR(100)`,
      `ALTER TABLE IF EXISTS books_purchases ADD COLUMN IF NOT EXISTS book_voucher_number VARCHAR(100)`,
      `ALTER TABLE IF EXISTS books_purchases ADD COLUMN IF NOT EXISTS book_voucher_date DATE`,
      `ALTER TABLE IF EXISTS books_purchases ADD COLUMN IF NOT EXISTS return_period VARCHAR(10)`,
      `ALTER TABLE IF EXISTS books_purchases ADD COLUMN IF NOT EXISTS voucher_type VARCHAR(50)`,
      `ALTER TABLE IF EXISTS books_purchases ADD COLUMN IF NOT EXISTS reverse_charge VARCHAR(10)`,
      `ALTER TABLE IF EXISTS books_purchases ADD COLUMN IF NOT EXISTS applicable_tax_rate_pct DECIMAL(5, 2)`,
      `ALTER TABLE IF EXISTS books_purchases ADD COLUMN IF NOT EXISTS note_type VARCHAR(20)`,
      `ALTER TABLE IF EXISTS books_purchases ADD COLUMN IF NOT EXISTS other_amount DECIMAL(15, 2) DEFAULT 0`,
      `ALTER TABLE IF EXISTS books_purchases ADD COLUMN IF NOT EXISTS boe_date DATE`,
      `ALTER TABLE IF EXISTS books_purchases ADD COLUMN IF NOT EXISTS boe_number VARCHAR(100)`,
    ],
  },
  {
    id: '20260506_einvoice_table',
    statements: [
      `CREATE TABLE IF NOT EXISTS e_invoice_data (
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
        fingerprint VARCHAR(64),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`,
      `DO $$
       BEGIN
         IF to_regclass('public.e_invoice_data') IS NOT NULL THEN
           EXECUTE 'CREATE INDEX IF NOT EXISTS idx_einvoice_client_fy_period ON e_invoice_data (client_id, financial_year_id, return_period)';
           EXECUTE 'CREATE INDEX IF NOT EXISTS idx_einvoice_date_filter ON e_invoice_data (invoice_date, return_period)';
           EXECUTE 'CREATE UNIQUE INDEX IF NOT EXISTS uniq_einvoice_import_fingerprint ON e_invoice_data (client_id, financial_year_id, return_period, fingerprint) WHERE fingerprint IS NOT NULL';
         END IF;
       END $$`,
    ],
  },
  {
    id: '20260608_einvoice_gstin_applicability_and_dedup',
    statements: [
      `ALTER TABLE IF EXISTS client_gstins ADD COLUMN IF NOT EXISTS e_invoice_applicable BOOLEAN DEFAULT true`,
      `ALTER TABLE IF EXISTS e_invoice_data ADD COLUMN IF NOT EXISTS fingerprint VARCHAR(64)`,
      `DO $$
       BEGIN
         IF to_regclass('public.e_invoice_data') IS NOT NULL THEN
           EXECUTE 'CREATE UNIQUE INDEX IF NOT EXISTS uniq_einvoice_import_fingerprint ON e_invoice_data (client_id, financial_year_id, return_period, fingerprint) WHERE fingerprint IS NOT NULL';
         END IF;
       END $$`,
    ],
  },
  {
    id: '20260506_gstr3b_schema_centralized',
    statements: [
      `CREATE TABLE IF NOT EXISTS gstr3b_data (
        id SERIAL PRIMARY KEY,
        client_id INTEGER REFERENCES clients(id) ON DELETE CASCADE,
        financial_year_id INTEGER REFERENCES financial_years(id),
        return_period VARCHAR(10) NOT NULL,
        outward_taxable_value DECIMAL(15, 2) DEFAULT 0,
        outward_taxable_igst DECIMAL(15, 2) DEFAULT 0,
        outward_taxable_cgst DECIMAL(15, 2) DEFAULT 0,
        outward_taxable_sgst DECIMAL(15, 2) DEFAULT 0,
        outward_taxable_cess DECIMAL(15, 2) DEFAULT 0,
        outward_zero_rated_value DECIMAL(15, 2) DEFAULT 0,
        outward_zero_rated_igst DECIMAL(15, 2) DEFAULT 0,
        outward_zero_rated DECIMAL(15, 2) DEFAULT 0,
        outward_nil_rated DECIMAL(15, 2) DEFAULT 0,
        outward_exempt DECIMAL(15, 2) DEFAULT 0,
        inward_reverse_charge_value DECIMAL(15, 2) DEFAULT 0,
        inward_reverse_charge DECIMAL(15, 2) DEFAULT 0,
        inward_reverse_charge_igst DECIMAL(15, 2) DEFAULT 0,
        inward_reverse_charge_cgst DECIMAL(15, 2) DEFAULT 0,
        inward_reverse_charge_sgst DECIMAL(15, 2) DEFAULT 0,
        inward_reverse_charge_cess DECIMAL(15, 2) DEFAULT 0,
        non_gst_outward DECIMAL(15, 2) DEFAULT 0,
        interstate_unreg_taxable DECIMAL(15, 2) DEFAULT 0,
        interstate_unreg_igst DECIMAL(15, 2) DEFAULT 0,
        interstate_comp_taxable DECIMAL(15, 2) DEFAULT 0,
        interstate_comp_igst DECIMAL(15, 2) DEFAULT 0,
        interstate_uin_taxable DECIMAL(15, 2) DEFAULT 0,
        interstate_uin_igst DECIMAL(15, 2) DEFAULT 0,
        itc_import_goods_igst DECIMAL(15, 2) DEFAULT 0,
        itc_import_goods_cgst DECIMAL(15, 2) DEFAULT 0,
        itc_import_goods_sgst DECIMAL(15, 2) DEFAULT 0,
        itc_import_goods_cess DECIMAL(15, 2) DEFAULT 0,
        itc_import_services_igst DECIMAL(15, 2) DEFAULT 0,
        itc_import_services_cgst DECIMAL(15, 2) DEFAULT 0,
        itc_import_services_sgst DECIMAL(15, 2) DEFAULT 0,
        itc_import_services_cess DECIMAL(15, 2) DEFAULT 0,
        itc_reverse_charge_igst DECIMAL(15, 2) DEFAULT 0,
        itc_reverse_charge_cgst DECIMAL(15, 2) DEFAULT 0,
        itc_reverse_charge_sgst DECIMAL(15, 2) DEFAULT 0,
        itc_reverse_charge_cess DECIMAL(15, 2) DEFAULT 0,
        itc_isd_igst DECIMAL(15, 2) DEFAULT 0,
        itc_isd_cgst DECIMAL(15, 2) DEFAULT 0,
        itc_isd_sgst DECIMAL(15, 2) DEFAULT 0,
        itc_isd_cess DECIMAL(15, 2) DEFAULT 0,
        itc_other_igst DECIMAL(15, 2) DEFAULT 0,
        itc_other_cgst DECIMAL(15, 2) DEFAULT 0,
        itc_other_sgst DECIMAL(15, 2) DEFAULT 0,
        itc_other_cess DECIMAL(15, 2) DEFAULT 0,
        itc_igst DECIMAL(15, 2) DEFAULT 0,
        itc_cgst DECIMAL(15, 2) DEFAULT 0,
        itc_sgst DECIMAL(15, 2) DEFAULT 0,
        itc_cess DECIMAL(15, 2) DEFAULT 0,
        itc_reversed_igst DECIMAL(15, 2) DEFAULT 0,
        itc_reversed_cgst DECIMAL(15, 2) DEFAULT 0,
        itc_reversed_sgst DECIMAL(15, 2) DEFAULT 0,
        itc_reversed_cess DECIMAL(15, 2) DEFAULT 0,
        itc_reversed_other_igst DECIMAL(15, 2) DEFAULT 0,
        itc_reversed_other_cgst DECIMAL(15, 2) DEFAULT 0,
        itc_reversed_other_sgst DECIMAL(15, 2) DEFAULT 0,
        itc_reversed_other_cess DECIMAL(15, 2) DEFAULT 0,
        itc_net_igst DECIMAL(15, 2) DEFAULT 0,
        itc_net_cgst DECIMAL(15, 2) DEFAULT 0,
        itc_net_sgst DECIMAL(15, 2) DEFAULT 0,
        itc_net_cess DECIMAL(15, 2) DEFAULT 0,
        itc_ineligible_igst DECIMAL(15, 2) DEFAULT 0,
        itc_ineligible_cgst DECIMAL(15, 2) DEFAULT 0,
        itc_ineligible_sgst DECIMAL(15, 2) DEFAULT 0,
        itc_ineligible_cess DECIMAL(15, 2) DEFAULT 0,
        exempt_inter DECIMAL(15, 2) DEFAULT 0,
        exempt_intra DECIMAL(15, 2) DEFAULT 0,
        nil_inter DECIMAL(15, 2) DEFAULT 0,
        nil_intra DECIMAL(15, 2) DEFAULT 0,
        non_gst_inter DECIMAL(15, 2) DEFAULT 0,
        non_gst_intra DECIMAL(15, 2) DEFAULT 0,
        interest_igst DECIMAL(15, 2) DEFAULT 0,
        interest_cgst DECIMAL(15, 2) DEFAULT 0,
        interest_sgst DECIMAL(15, 2) DEFAULT 0,
        interest_cess DECIMAL(15, 2) DEFAULT 0,
        late_fee_cgst DECIMAL(15, 2) DEFAULT 0,
        late_fee_sgst DECIMAL(15, 2) DEFAULT 0,
        tax_payable_igst DECIMAL(15, 2) DEFAULT 0,
        tax_payable_cgst DECIMAL(15, 2) DEFAULT 0,
        tax_payable_sgst DECIMAL(15, 2) DEFAULT 0,
        tax_payable_cess DECIMAL(15, 2) DEFAULT 0,
        tax_paid_cash_igst DECIMAL(15, 2) DEFAULT 0,
        tax_paid_cash_cgst DECIMAL(15, 2) DEFAULT 0,
        tax_paid_cash_sgst DECIMAL(15, 2) DEFAULT 0,
        tax_paid_cash_cess DECIMAL(15, 2) DEFAULT 0,
        tax_paid_itc_igst DECIMAL(15, 2) DEFAULT 0,
        tax_paid_itc_cgst DECIMAL(15, 2) DEFAULT 0,
        tax_paid_itc_sgst DECIMAL(15, 2) DEFAULT 0,
        tax_paid_itc_cess DECIMAL(15, 2) DEFAULT 0,
        tax_payable_rcm_igst DECIMAL(15, 2) DEFAULT 0,
        tax_payable_rcm_cgst DECIMAL(15, 2) DEFAULT 0,
        tax_payable_rcm_sgst DECIMAL(15, 2) DEFAULT 0,
        tax_payable_rcm_cess DECIMAL(15, 2) DEFAULT 0,
        tax_paid_cash_rcm_igst DECIMAL(15, 2) DEFAULT 0,
        tax_paid_cash_rcm_cgst DECIMAL(15, 2) DEFAULT 0,
        tax_paid_cash_rcm_sgst DECIMAL(15, 2) DEFAULT 0,
        tax_paid_cash_rcm_cess DECIMAL(15, 2) DEFAULT 0,
        interest DECIMAL(15, 2) DEFAULT 0,
        late_fee DECIMAL(15, 2) DEFAULT 0,
        filing_status VARCHAR(20) DEFAULT 'Not Filed',
        filing_date DATE,
        arn VARCHAR(50),
        gstin VARCHAR(15),
        legal_name VARCHAR(255),
        trade_name VARCHAR(255),
        is_frozen BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(client_id, return_period)
      )`,
      `ALTER TABLE IF EXISTS gstr3b_data ADD COLUMN IF NOT EXISTS eco_taxable_value_i DECIMAL(15, 2) DEFAULT 0`,
      `ALTER TABLE IF EXISTS gstr3b_data ADD COLUMN IF NOT EXISTS eco_igst_i DECIMAL(15, 2) DEFAULT 0`,
      `ALTER TABLE IF EXISTS gstr3b_data ADD COLUMN IF NOT EXISTS eco_cgst_i DECIMAL(15, 2) DEFAULT 0`,
      `ALTER TABLE IF EXISTS gstr3b_data ADD COLUMN IF NOT EXISTS eco_sgst_i DECIMAL(15, 2) DEFAULT 0`,
      `ALTER TABLE IF EXISTS gstr3b_data ADD COLUMN IF NOT EXISTS eco_cess_i DECIMAL(15, 2) DEFAULT 0`,
      `ALTER TABLE IF EXISTS gstr3b_data ADD COLUMN IF NOT EXISTS eco_taxable_value_ii DECIMAL(15, 2) DEFAULT 0`,
      `ALTER TABLE IF EXISTS gstr3b_data ADD COLUMN IF NOT EXISTS eco_igst_ii DECIMAL(15, 2) DEFAULT 0`,
      `ALTER TABLE IF EXISTS gstr3b_data ADD COLUMN IF NOT EXISTS eco_cgst_ii DECIMAL(15, 2) DEFAULT 0`,
      `ALTER TABLE IF EXISTS gstr3b_data ADD COLUMN IF NOT EXISTS eco_sgst_ii DECIMAL(15, 2) DEFAULT 0`,
      `ALTER TABLE IF EXISTS gstr3b_data ADD COLUMN IF NOT EXISTS eco_cess_ii DECIMAL(15, 2) DEFAULT 0`,
      `ALTER TABLE IF EXISTS gstr3b_data ADD COLUMN IF NOT EXISTS outward_nil_rated_value DECIMAL(15, 2) DEFAULT 0`,
      `ALTER TABLE IF EXISTS gstr3b_data ADD COLUMN IF NOT EXISTS outward_nil_rated_igst DECIMAL(15, 2) DEFAULT 0`,
      `ALTER TABLE IF EXISTS gstr3b_data ADD COLUMN IF NOT EXISTS outward_nil_rated_cgst DECIMAL(15, 2) DEFAULT 0`,
      `ALTER TABLE IF EXISTS gstr3b_data ADD COLUMN IF NOT EXISTS outward_nil_rated_sgst DECIMAL(15, 2) DEFAULT 0`,
      `ALTER TABLE IF EXISTS gstr3b_data ADD COLUMN IF NOT EXISTS outward_nil_rated_cess DECIMAL(15, 2) DEFAULT 0`,
      `ALTER TABLE IF EXISTS gstr3b_data ADD COLUMN IF NOT EXISTS itc_ineligible_other_igst DECIMAL(15, 2) DEFAULT 0`,
      `ALTER TABLE IF EXISTS gstr3b_data ADD COLUMN IF NOT EXISTS itc_ineligible_other_cgst DECIMAL(15, 2) DEFAULT 0`,
      `ALTER TABLE IF EXISTS gstr3b_data ADD COLUMN IF NOT EXISTS itc_ineligible_other_sgst DECIMAL(15, 2) DEFAULT 0`,
      `ALTER TABLE IF EXISTS gstr3b_data ADD COLUMN IF NOT EXISTS itc_ineligible_other_cess DECIMAL(15, 2) DEFAULT 0`,
      `DO $$
       BEGIN
         IF to_regclass('public.gstr3b_data') IS NOT NULL THEN
           EXECUTE 'CREATE INDEX IF NOT EXISTS idx_gstr3b_client_fy_period ON gstr3b_data (client_id, financial_year_id, return_period)';
         END IF;
       END $$`,
    ],
  },
  {
    id: '20260511_ims_actions',
    statements: [
      `CREATE TABLE IF NOT EXISTS ims_actions (
        id SERIAL PRIMARY KEY,
        client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
        financial_year_id INTEGER NOT NULL REFERENCES financial_years(id) ON DELETE CASCADE,
        gstr2b_id INTEGER NOT NULL REFERENCES gstr2b_data(id) ON DELETE CASCADE,
        action_status VARCHAR(32) NOT NULL,
        action_source VARCHAR(32) DEFAULT 'manual',
        notes TEXT,
        acted_by INTEGER REFERENCES users(id),
        acted_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(client_id, financial_year_id, gstr2b_id)
      )`,
      `CREATE INDEX IF NOT EXISTS idx_ims_actions_scope ON ims_actions(client_id, financial_year_id)`,
      `CREATE INDEX IF NOT EXISTS idx_ims_actions_status ON ims_actions(action_status)`,
      `CREATE INDEX IF NOT EXISTS idx_ims_actions_gstr2b_id ON ims_actions(gstr2b_id)`,
      `ALTER TABLE IF EXISTS gstr2b_data ADD COLUMN IF NOT EXISTS ims_status VARCHAR(50)`,
    ],
  },
  {
    id: '20260511_gst_approval_override_audit',
    statements: [
      `CREATE TABLE IF NOT EXISTS ims_action_approval_requests (
        id SERIAL PRIMARY KEY,
        client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
        financial_year_id INTEGER NOT NULL REFERENCES financial_years(id) ON DELETE CASCADE,
        action_status VARCHAR(32) NOT NULL,
        record_ids INTEGER[] NOT NULL DEFAULT '{}'::INTEGER[],
        request_notes TEXT,
        requested_by INTEGER REFERENCES users(id),
        requested_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        approval_status VARCHAR(16) NOT NULL DEFAULT 'PENDING',
        reviewed_by INTEGER REFERENCES users(id),
        reviewed_at TIMESTAMP,
        reviewer_notes TEXT,
        applied_count INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE INDEX IF NOT EXISTS idx_ims_approval_scope
       ON ims_action_approval_requests(client_id, financial_year_id, approval_status, requested_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_ims_approval_requested_by
       ON ims_action_approval_requests(requested_by, requested_at DESC)`,

      `CREATE TABLE IF NOT EXISTS compliance_status_overrides (
        id SERIAL PRIMARY KEY,
        client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
        financial_year_id INTEGER NOT NULL REFERENCES financial_years(id) ON DELETE CASCADE,
        return_period VARCHAR(10) NOT NULL,
        module_key VARCHAR(32) NOT NULL,
        override_status VARCHAR(64) NOT NULL,
        reason TEXT,
        requested_by INTEGER REFERENCES users(id),
        requested_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        approval_status VARCHAR(16) NOT NULL DEFAULT 'APPROVED',
        reviewed_by INTEGER REFERENCES users(id),
        reviewed_at TIMESTAMP,
        reviewer_notes TEXT,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE INDEX IF NOT EXISTS idx_compliance_override_scope
       ON compliance_status_overrides(client_id, financial_year_id, return_period, module_key, approval_status, is_active, requested_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_compliance_override_pending
       ON compliance_status_overrides(client_id, financial_year_id, approval_status)
       WHERE approval_status = 'PENDING' AND is_active = TRUE`,

      `CREATE TABLE IF NOT EXISTS gst_activity_log (
        id SERIAL PRIMARY KEY,
        client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
        financial_year_id INTEGER REFERENCES financial_years(id) ON DELETE SET NULL,
        module_key VARCHAR(32) NOT NULL,
        action_type VARCHAR(64) NOT NULL,
        severity VARCHAR(16) NOT NULL DEFAULT 'info',
        entity_type VARCHAR(64),
        entity_ids JSONB,
        details JSONB,
        created_by INTEGER REFERENCES users(id),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE INDEX IF NOT EXISTS idx_gst_activity_scope
       ON gst_activity_log(client_id, financial_year_id, module_key, created_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_gst_activity_severity
       ON gst_activity_log(client_id, severity, created_at DESC)`,
    ],
  },
  {
    id: '20260512_ims_action_history',
    statements: [
      `CREATE TABLE IF NOT EXISTS ims_action_history (
        id SERIAL PRIMARY KEY,
        client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
        financial_year_id INTEGER REFERENCES financial_years(id) ON DELETE SET NULL,
        gstr2b_id INTEGER NOT NULL REFERENCES gstr2b_data(id) ON DELETE CASCADE,
        previous_action_status VARCHAR(32),
        new_action_status VARCHAR(32) NOT NULL,
        action_source VARCHAR(32) DEFAULT 'manual',
        notes TEXT,
        acted_by INTEGER REFERENCES users(id),
        acted_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        context JSONB,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE INDEX IF NOT EXISTS idx_ims_action_history_scope
       ON ims_action_history(client_id, financial_year_id, acted_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_ims_action_history_record
       ON ims_action_history(gstr2b_id, acted_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_ims_action_history_status
       ON ims_action_history(new_action_status, acted_at DESC)`,
    ],
  },
  {
    id: '20260512_books_import_update_snapshots',
    statements: [
      `CREATE TABLE IF NOT EXISTS books_import_update_snapshots (
        id SERIAL PRIMARY KEY,
        batch_id INTEGER NOT NULL REFERENCES books_import_batches(id) ON DELETE CASCADE,
        module VARCHAR(20) NOT NULL,
        target_table VARCHAR(40) NOT NULL,
        target_record_id INTEGER NOT NULL,
        old_data JSONB NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(batch_id, target_table, target_record_id)
      )`,
      `CREATE INDEX IF NOT EXISTS idx_books_import_update_snapshots_batch
       ON books_import_update_snapshots(batch_id, created_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_books_import_update_snapshots_target
       ON books_import_update_snapshots(target_table, target_record_id)`,
    ],
  },
  {
    id: '20260513_books_invoice_type_widen',
    statements: [
      `ALTER TABLE IF EXISTS books_sales
       ADD COLUMN IF NOT EXISTS invoice_type VARCHAR(50)`,
      `ALTER TABLE IF EXISTS books_purchases
       ADD COLUMN IF NOT EXISTS invoice_type VARCHAR(50)`,
      `ALTER TABLE IF EXISTS books_sales
       ALTER COLUMN invoice_type TYPE VARCHAR(50)`,
      `ALTER TABLE IF EXISTS books_purchases
       ALTER COLUMN invoice_type TYPE VARCHAR(50)`,
    ],
  },
  {
    id: '20260526_reconciliation_column_compat',
    statements: [
      `ALTER TABLE IF EXISTS gstr1_data ADD COLUMN IF NOT EXISTS rate DECIMAL(9, 2)`,
      `ALTER TABLE IF EXISTS gstr1_data ADD COLUMN IF NOT EXISTS tax_rate DECIMAL(9, 2)`,
      `ALTER TABLE IF EXISTS gstr2b_data ADD COLUMN IF NOT EXISTS rate DECIMAL(9, 2)`,
      `ALTER TABLE IF EXISTS gstr2b_data ADD COLUMN IF NOT EXISTS tax_rate DECIMAL(9, 2)`,
      `ALTER TABLE IF EXISTS books_sales ADD COLUMN IF NOT EXISTS rate DECIMAL(9, 2)`,
      `ALTER TABLE IF EXISTS books_sales ADD COLUMN IF NOT EXISTS tax_rate DECIMAL(9, 2)`,
      `ALTER TABLE IF EXISTS books_purchases ADD COLUMN IF NOT EXISTS rate DECIMAL(9, 2)`,
      `ALTER TABLE IF EXISTS books_purchases ADD COLUMN IF NOT EXISTS tax_rate DECIMAL(9, 2)`,
      `ALTER TABLE IF EXISTS books_sales ADD COLUMN IF NOT EXISTS invoice_type VARCHAR(50)`,
      `ALTER TABLE IF EXISTS books_purchases ADD COLUMN IF NOT EXISTS invoice_type VARCHAR(50)`,
    ],
  },
  {
    id: '20260603_books_import_transfer_items',
    statements: [
      `CREATE TABLE IF NOT EXISTS books_import_transfer_items (
        id SERIAL PRIMARY KEY,
        batch_id INTEGER NOT NULL REFERENCES books_import_batches(id) ON DELETE CASCADE,
        module VARCHAR(20) NOT NULL,
        row_number INTEGER,
        voucher_id INTEGER,
        voucher_number VARCHAR(100),
        voucher_date DATE,
        effective_date DATE,
        voucher_type VARCHAR(100),
        reference_number VARCHAR(100),
        party_name VARCHAR(255),
        debit_total DECIMAL(18, 2) DEFAULT 0,
        credit_total DECIMAL(18, 2) DEFAULT 0,
        difference DECIMAL(18, 2) DEFAULT 0,
        tolerance DECIMAL(18, 2) DEFAULT 0,
        classification_status VARCHAR(32) DEFAULT 'balanced',
        transfer_reason TEXT,
        needs_ledger_mapping BOOLEAN DEFAULT FALSE,
        unknown_ledgers JSONB DEFAULT '[]'::jsonb,
        debit_ledgers JSONB DEFAULT '[]'::jsonb,
        credit_ledgers JSONB DEFAULT '[]'::jsonb,
        ledger_lines JSONB DEFAULT '[]'::jsonb,
        source_details JSONB DEFAULT '{}'::jsonb,
        validation_warnings JSONB DEFAULT '[]'::jsonb,
        decision VARCHAR(50) DEFAULT 'pending',
        decision_reason TEXT,
        decision_by INTEGER REFERENCES users(id),
        decision_at TIMESTAMP,
        final_status VARCHAR(50),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE INDEX IF NOT EXISTS idx_books_import_transfer_batch
       ON books_import_transfer_items(batch_id, classification_status, decision)`,
      `CREATE INDEX IF NOT EXISTS idx_books_import_transfer_voucher
       ON books_import_transfer_items(batch_id, voucher_id)`,
    ],
  },
  {
    id: '20260513_gst_filing_summary',
    statements: [
      `CREATE TABLE IF NOT EXISTS gst_filing_summary (
        id SERIAL PRIMARY KEY,
        client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
        financial_year_id INTEGER NOT NULL REFERENCES financial_years(id) ON DELETE CASCADE,
        return_period VARCHAR(10) NOT NULL,
        return_type VARCHAR(16) NOT NULL,
        filing_status VARCHAR(32) NOT NULL DEFAULT 'NOT_FILED',
        filed_date DATE,
        due_date DATE,
        arn VARCHAR(64),
        source VARCHAR(32) NOT NULL DEFAULT 'MANUAL',
        raw_data JSONB,
        synced_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        created_by INTEGER REFERENCES users(id),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(client_id, financial_year_id, return_period, return_type)
      )`,
      `CREATE INDEX IF NOT EXISTS idx_gst_filing_summary_scope
       ON gst_filing_summary(client_id, financial_year_id, return_period, return_type)`,
      `CREATE INDEX IF NOT EXISTS idx_gst_filing_summary_status
       ON gst_filing_summary(client_id, financial_year_id, return_type, filing_status)`,
      `CREATE INDEX IF NOT EXISTS idx_gst_filing_summary_synced
       ON gst_filing_summary(client_id, financial_year_id, synced_at DESC)`,
    ],
  },
  {
    id: '20260520_compliance_period_verifications',
    statements: [
      `CREATE TABLE IF NOT EXISTS compliance_period_verifications (
        id SERIAL PRIMARY KEY,
        client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
        financial_year_id INTEGER NOT NULL REFERENCES financial_years(id) ON DELETE CASCADE,
        return_period VARCHAR(10) NOT NULL,
        is_verified BOOLEAN NOT NULL DEFAULT FALSE,
        notes TEXT,
        verified_by INTEGER REFERENCES users(id),
        verified_at TIMESTAMP,
        unverified_by INTEGER REFERENCES users(id),
        unverified_at TIMESTAMP,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(client_id, financial_year_id, return_period)
      )`,
      `CREATE INDEX IF NOT EXISTS idx_compliance_period_verifications_scope
       ON compliance_period_verifications(client_id, financial_year_id, return_period)`,
    ],
  },
  {
    id: '20260520_gstr1_extended_sections',
    statements: [
      `ALTER TABLE IF EXISTS gstr1_data ADD COLUMN IF NOT EXISTS note_type VARCHAR(20)`,
      `ALTER TABLE IF EXISTS gstr1_data ADD COLUMN IF NOT EXISTS hsn_code VARCHAR(20)`,
      `ALTER TABLE IF EXISTS gstr1_data ADD COLUMN IF NOT EXISTS description TEXT`,
      `ALTER TABLE IF EXISTS gstr1_data ADD COLUMN IF NOT EXISTS uqc VARCHAR(20)`,
      `ALTER TABLE IF EXISTS gstr1_data ADD COLUMN IF NOT EXISTS quantity DECIMAL(15, 3) DEFAULT 0`,
      `ALTER TABLE IF EXISTS gstr1_data ADD COLUMN IF NOT EXISTS nil_rated DECIMAL(15, 2) DEFAULT 0`,
      `ALTER TABLE IF EXISTS gstr1_data ADD COLUMN IF NOT EXISTS exempted DECIMAL(15, 2) DEFAULT 0`,
      `ALTER TABLE IF EXISTS gstr1_data ADD COLUMN IF NOT EXISTS non_gst DECIMAL(15, 2) DEFAULT 0`,
    ],
  },
  {
    id: '20260520_gst_month_close_workflow',
    statements: [
      `CREATE TABLE IF NOT EXISTS gst_client_compliance_profiles (
        id SERIAL PRIMARY KEY,
        client_id INTEGER NOT NULL UNIQUE REFERENCES clients(id) ON DELETE CASCADE,
        registration_type VARCHAR(32) NOT NULL DEFAULT 'regular',
        filing_frequency VARCHAR(16) NOT NULL DEFAULT 'monthly',
        qrmp_enabled BOOLEAN NOT NULL DEFAULT false,
        iff_enabled BOOLEAN NOT NULL DEFAULT false,
        iff_months INTEGER[] NOT NULL DEFAULT ARRAY[1, 2]::INTEGER[],
        pmt06_required BOOLEAN NOT NULL DEFAULT false,
        notes TEXT,
        created_by INTEGER REFERENCES users(id),
        updated_by INTEGER REFERENCES users(id),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`,
      `ALTER TABLE IF EXISTS gst_client_compliance_profiles ADD COLUMN IF NOT EXISTS registration_type VARCHAR(32) NOT NULL DEFAULT 'regular'`,
      `ALTER TABLE IF EXISTS gst_client_compliance_profiles ADD COLUMN IF NOT EXISTS filing_frequency VARCHAR(16) NOT NULL DEFAULT 'monthly'`,
      `ALTER TABLE IF EXISTS gst_client_compliance_profiles ADD COLUMN IF NOT EXISTS qrmp_enabled BOOLEAN NOT NULL DEFAULT false`,
      `ALTER TABLE IF EXISTS gst_client_compliance_profiles ADD COLUMN IF NOT EXISTS iff_enabled BOOLEAN NOT NULL DEFAULT false`,
      `ALTER TABLE IF EXISTS gst_client_compliance_profiles ADD COLUMN IF NOT EXISTS iff_months INTEGER[] NOT NULL DEFAULT ARRAY[1, 2]::INTEGER[]`,
      `ALTER TABLE IF EXISTS gst_client_compliance_profiles ADD COLUMN IF NOT EXISTS pmt06_required BOOLEAN NOT NULL DEFAULT false`,
      `CREATE TABLE IF NOT EXISTS gst_month_close_status (
        id SERIAL PRIMARY KEY,
        client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
        financial_year_id INTEGER NOT NULL REFERENCES financial_years(id) ON DELETE CASCADE,
        return_period VARCHAR(10) NOT NULL,
        gstr1a_status VARCHAR(32) NOT NULL DEFAULT 'NOT_REVIEWED',
        gstr1a_notes TEXT,
        gstr1a_required_override BOOLEAN,
        approval_status VARCHAR(32) NOT NULL DEFAULT 'DRAFT',
        approved_by INTEGER REFERENCES users(id),
        approved_at TIMESTAMP,
        approval_notes TEXT,
        is_frozen BOOLEAN NOT NULL DEFAULT false,
        frozen_by INTEGER REFERENCES users(id),
        frozen_at TIMESTAMP,
        freeze_notes TEXT,
        updated_by INTEGER REFERENCES users(id),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(client_id, financial_year_id, return_period)
      )`,
      `CREATE INDEX IF NOT EXISTS idx_gst_month_close_scope ON gst_month_close_status(client_id, financial_year_id, return_period)`,
      `CREATE TABLE IF NOT EXISTS gst_pmt06_challans (
        id SERIAL PRIMARY KEY,
        client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
        financial_year_id INTEGER NOT NULL REFERENCES financial_years(id) ON DELETE CASCADE,
        return_period VARCHAR(10) NOT NULL,
        challan_status VARCHAR(32) NOT NULL DEFAULT 'PENDING',
        challan_date DATE,
        challan_ref VARCHAR(80),
        amount DECIMAL(15, 2) NOT NULL DEFAULT 0,
        notes TEXT,
        created_by INTEGER REFERENCES users(id),
        updated_by INTEGER REFERENCES users(id),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(client_id, financial_year_id, return_period)
      )`,
      `CREATE INDEX IF NOT EXISTS idx_gst_pmt06_scope ON gst_pmt06_challans(client_id, financial_year_id, return_period)`,
      `CREATE TABLE IF NOT EXISTS gst_month_close_events (
        id SERIAL PRIMARY KEY,
        client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
        financial_year_id INTEGER REFERENCES financial_years(id) ON DELETE SET NULL,
        return_period VARCHAR(10),
        event_type VARCHAR(64) NOT NULL,
        severity VARCHAR(16) NOT NULL DEFAULT 'info',
        details JSONB,
        created_by INTEGER REFERENCES users(id),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE INDEX IF NOT EXISTS idx_gst_month_close_events_scope ON gst_month_close_events(client_id, financial_year_id, return_period, created_at DESC)`,
    ],
  },
  {
    id: '20260604_gst_portal_download_files_cloud_store',
    statements: [
      `CREATE TABLE IF NOT EXISTS gst_portal_download_files (
        id SERIAL PRIMARY KEY,
        workspace_id INTEGER,
        client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
        source_run_id VARCHAR(64) NOT NULL DEFAULT '',
        company_name TEXT NOT NULL DEFAULT '',
        gstin VARCHAR(15) NOT NULL DEFAULT '',
        financial_year VARCHAR(32) NOT NULL DEFAULT '',
        return_period VARCHAR(10) NOT NULL DEFAULT '',
        return_type VARCHAR(32) NOT NULL,
        quarter VARCHAR(16) NOT NULL DEFAULT '',
        month VARCHAR(20) NOT NULL DEFAULT '',
        file_format VARCHAR(32) NOT NULL DEFAULT '',
        file_name TEXT NOT NULL,
        file_ext VARCHAR(16) NOT NULL DEFAULT '',
        content_type TEXT NOT NULL DEFAULT '',
        file_size BIGINT NOT NULL DEFAULT 0,
        sha256 VARCHAR(64) NOT NULL,
        local_file_path TEXT NOT NULL DEFAULT '',
        file_content BYTEA NOT NULL,
        metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
        downloaded_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS uniq_gst_portal_download_files_scope_hash
       ON gst_portal_download_files(client_id, gstin, financial_year, return_type, return_period, file_name, sha256)`,
      `CREATE INDEX IF NOT EXISTS idx_gst_portal_download_files_scope
       ON gst_portal_download_files(client_id, return_type, financial_year, return_period, downloaded_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_gst_portal_download_files_gstin
       ON gst_portal_download_files(client_id, gstin, downloaded_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_gst_portal_download_files_run
       ON gst_portal_download_files(source_run_id, downloaded_at DESC)`,
    ],
  },
  {
    id: '20260610_gstr3b_gstin_scope',
    statements: [
      `ALTER TABLE IF EXISTS gstr3b_data ADD COLUMN IF NOT EXISTS gstin_id INTEGER REFERENCES client_gstins(id)`,
      `UPDATE gstr3b_data g
       SET gstin_id = cg.id
       FROM client_gstins cg
       WHERE g.gstin_id IS NULL
         AND cg.client_id = g.client_id
         AND UPPER(COALESCE(cg.gstin, '')) = UPPER(COALESCE(g.gstin, ''))
         AND COALESCE(g.gstin, '') <> ''`,
      `ALTER TABLE IF EXISTS gstr3b_data DROP CONSTRAINT IF EXISTS gstr3b_data_client_id_return_period_key`,
      `CREATE INDEX IF NOT EXISTS idx_gstr3b_client_gstin_period
       ON gstr3b_data (client_id, gstin_id, financial_year_id, return_period)`,
      `CREATE UNIQUE INDEX IF NOT EXISTS uniq_gstr3b_client_period_gstin_id
       ON gstr3b_data (client_id, return_period, gstin_id)
       WHERE gstin_id IS NOT NULL`,
      `CREATE UNIQUE INDEX IF NOT EXISTS uniq_gstr3b_client_period_gstin_text
       ON gstr3b_data (client_id, return_period, UPPER(gstin))
       WHERE gstin_id IS NULL AND gstin IS NOT NULL`,
    ],
  },
  {
    id: '20260608_books_sales_item_details_columns',
    statements: [
      `ALTER TABLE IF EXISTS books_sales ADD COLUMN IF NOT EXISTS hsn_code VARCHAR(20)`,
      `ALTER TABLE IF EXISTS books_sales ADD COLUMN IF NOT EXISTS description TEXT`,
    ],
  },
];

async function runSchemaMigrations() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id VARCHAR(128) PRIMARY KEY,
      executed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  for (const migration of MIGRATIONS) {
    const exists = await pool.query('SELECT 1 FROM schema_migrations WHERE id = $1 LIMIT 1', [migration.id]);
    if (exists.rows.length > 0) continue;

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (const statement of migration.statements) {
        await client.query(statement);
      }
      await client.query('INSERT INTO schema_migrations (id) VALUES ($1)', [migration.id]);
      await client.query('COMMIT');
      console.log(`Schema migration applied: ${migration.id}`);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}

module.exports = {
  runSchemaMigrations,
};

-- Compliance GST domain schema.
-- Drafted for the Spring Boot/Flyway migration path after moving the audited
-- Compliance GST route groups into platform/backend.
-- This migration is intentionally additive and idempotent so it can be reviewed
-- against the current database before Flyway baseline adoption.

CREATE TABLE IF NOT EXISTS users (
  id BIGSERIAL PRIMARY KEY,
  username TEXT,
  email TEXT,
  name TEXT,
  role TEXT,
  password_hash TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS workspaces (
  id BIGSERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT,
  owner_user_id BIGINT,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS workspace_members (
  id BIGSERIAL PRIMARY KEY,
  workspace_id BIGINT NOT NULL,
  user_id BIGINT NOT NULL,
  role TEXT NOT NULL DEFAULT 'viewer',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (workspace_id, user_id)
);

CREATE TABLE IF NOT EXISTS clients (
  id BIGSERIAL PRIMARY KEY,
  workspace_id BIGINT,
  name TEXT NOT NULL,
  legal_name TEXT,
  gstin TEXT,
  pan TEXT,
  state TEXT,
  registration_type TEXT,
  filing_frequency TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS financial_years (
  id BIGSERIAL PRIMARY KEY,
  workspace_id BIGINT,
  client_id BIGINT,
  name TEXT NOT NULL,
  year_start DATE,
  year_end DATE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS client_gstins (
  id BIGSERIAL PRIMARY KEY,
  workspace_id BIGINT,
  client_id BIGINT NOT NULL,
  gstin TEXT NOT NULL,
  trade_name TEXT,
  legal_name TEXT,
  state_code TEXT,
  registration_type TEXT,
  is_primary BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (client_id, gstin)
);

CREATE TABLE IF NOT EXISTS uploads (
  id BIGSERIAL PRIMARY KEY,
  workspace_id BIGINT,
  client_id BIGINT NOT NULL,
  financial_year_id BIGINT,
  return_period TEXT,
  return_type TEXT,
  source_type TEXT,
  file_name TEXT,
  file_path TEXT,
  file_size BIGINT,
  status TEXT NOT NULL DEFAULT 'uploaded',
  row_count INTEGER NOT NULL DEFAULT 0,
  error_count INTEGER NOT NULL DEFAULT 0,
  uploaded_by BIGINT,
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS upload_validations (
  id BIGSERIAL PRIMARY KEY,
  upload_id BIGINT NOT NULL,
  row_number INTEGER,
  field_name TEXT,
  field_value TEXT,
  error_message TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'error',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS gstr1_data (
  id BIGSERIAL PRIMARY KEY,
  workspace_id BIGINT,
  client_id BIGINT NOT NULL,
  financial_year_id BIGINT,
  return_period TEXT NOT NULL,
  gstin TEXT,
  invoice_number TEXT,
  invoice_date DATE,
  invoice_type TEXT,
  note_type TEXT,
  note_number TEXT,
  note_date DATE,
  customer_name TEXT,
  customer_gstin TEXT,
  place_of_supply TEXT,
  reverse_charge TEXT,
  taxable_value NUMERIC(18,2) NOT NULL DEFAULT 0,
  igst NUMERIC(18,2) NOT NULL DEFAULT 0,
  cgst NUMERIC(18,2) NOT NULL DEFAULT 0,
  sgst NUMERIC(18,2) NOT NULL DEFAULT 0,
  cess NUMERIC(18,2) NOT NULL DEFAULT 0,
  total_tax NUMERIC(18,2) NOT NULL DEFAULT 0,
  invoice_value NUMERIC(18,2) NOT NULL DEFAULT 0,
  hsn_code TEXT,
  rate NUMERIC(10,2),
  source_type TEXT,
  raw_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS gstr2b_data (
  id BIGSERIAL PRIMARY KEY,
  workspace_id BIGINT,
  client_id BIGINT NOT NULL,
  financial_year_id BIGINT,
  return_period TEXT NOT NULL,
  gstin TEXT,
  supplier_name TEXT,
  supplier_gstin TEXT,
  invoice_number TEXT,
  invoice_date DATE,
  document_type TEXT,
  note_type TEXT,
  note_number TEXT,
  note_date DATE,
  place_of_supply TEXT,
  reverse_charge TEXT,
  taxable_value NUMERIC(18,2) NOT NULL DEFAULT 0,
  igst NUMERIC(18,2) NOT NULL DEFAULT 0,
  cgst NUMERIC(18,2) NOT NULL DEFAULT 0,
  sgst NUMERIC(18,2) NOT NULL DEFAULT 0,
  cess NUMERIC(18,2) NOT NULL DEFAULT 0,
  total_tax NUMERIC(18,2) NOT NULL DEFAULT 0,
  invoice_value NUMERIC(18,2) NOT NULL DEFAULT 0,
  itc_available TEXT,
  irn TEXT,
  irn_date DATE,
  source_type TEXT,
  ims_status TEXT,
  raw_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS gstr3b_data (
  id BIGSERIAL PRIMARY KEY,
  workspace_id BIGINT,
  client_id BIGINT NOT NULL,
  financial_year_id BIGINT,
  return_period TEXT NOT NULL,
  gstin TEXT,
  taxable_value NUMERIC(18,2) NOT NULL DEFAULT 0,
  outward_taxable_value NUMERIC(18,2) NOT NULL DEFAULT 0,
  inward_taxable_value NUMERIC(18,2) NOT NULL DEFAULT 0,
  igst NUMERIC(18,2) NOT NULL DEFAULT 0,
  cgst NUMERIC(18,2) NOT NULL DEFAULT 0,
  sgst NUMERIC(18,2) NOT NULL DEFAULT 0,
  cess NUMERIC(18,2) NOT NULL DEFAULT 0,
  itc_igst NUMERIC(18,2) NOT NULL DEFAULT 0,
  itc_cgst NUMERIC(18,2) NOT NULL DEFAULT 0,
  itc_sgst NUMERIC(18,2) NOT NULL DEFAULT 0,
  itc_cess NUMERIC(18,2) NOT NULL DEFAULT 0,
  is_frozen BOOLEAN NOT NULL DEFAULT FALSE,
  raw_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (client_id, financial_year_id, return_period)
);

CREATE TABLE IF NOT EXISTS e_invoice_data (
  id BIGSERIAL PRIMARY KEY,
  workspace_id BIGINT,
  client_id BIGINT NOT NULL,
  financial_year_id BIGINT,
  return_period TEXT,
  gstin TEXT,
  irn TEXT,
  irn_date DATE,
  invoice_number TEXT,
  invoice_date DATE,
  customer_name TEXT,
  customer_gstin TEXT,
  taxable_value NUMERIC(18,2) NOT NULL DEFAULT 0,
  igst NUMERIC(18,2) NOT NULL DEFAULT 0,
  cgst NUMERIC(18,2) NOT NULL DEFAULT 0,
  sgst NUMERIC(18,2) NOT NULL DEFAULT 0,
  cess NUMERIC(18,2) NOT NULL DEFAULT 0,
  invoice_value NUMERIC(18,2) NOT NULL DEFAULT 0,
  source_type TEXT,
  raw_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS books_sales (
  id BIGSERIAL PRIMARY KEY,
  workspace_id BIGINT,
  client_id BIGINT NOT NULL,
  financial_year_id BIGINT,
  return_period TEXT,
  gstin TEXT,
  invoice_number TEXT,
  invoice_date DATE,
  invoice_type TEXT,
  note_type TEXT,
  customer_name TEXT,
  customer_gstin TEXT,
  place_of_supply TEXT,
  reverse_charge TEXT,
  taxable_value NUMERIC(18,2) NOT NULL DEFAULT 0,
  igst NUMERIC(18,2) NOT NULL DEFAULT 0,
  cgst NUMERIC(18,2) NOT NULL DEFAULT 0,
  sgst NUMERIC(18,2) NOT NULL DEFAULT 0,
  cess NUMERIC(18,2) NOT NULL DEFAULT 0,
  invoice_value NUMERIC(18,2) NOT NULL DEFAULT 0,
  hsn_code TEXT,
  sales_ledger_name TEXT,
  vch_type TEXT,
  voucher_reference TEXT,
  raw_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS books_purchases (
  id BIGSERIAL PRIMARY KEY,
  workspace_id BIGINT,
  client_id BIGINT NOT NULL,
  financial_year_id BIGINT,
  return_period TEXT,
  gstin TEXT,
  invoice_number TEXT,
  invoice_date DATE,
  supplier_name TEXT,
  supplier_gstin TEXT,
  place_of_supply TEXT,
  reverse_charge TEXT,
  taxable_value NUMERIC(18,2) NOT NULL DEFAULT 0,
  igst NUMERIC(18,2) NOT NULL DEFAULT 0,
  cgst NUMERIC(18,2) NOT NULL DEFAULT 0,
  sgst NUMERIC(18,2) NOT NULL DEFAULT 0,
  cess NUMERIC(18,2) NOT NULL DEFAULT 0,
  invoice_value NUMERIC(18,2) NOT NULL DEFAULT 0,
  ledger_name TEXT,
  expense_category TEXT,
  voucher_reference TEXT,
  raw_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS compliance_settings (
  id BIGSERIAL PRIMARY KEY,
  client_id BIGINT NOT NULL UNIQUE,
  settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS gst_filing_summary (
  id BIGSERIAL PRIMARY KEY,
  workspace_id BIGINT,
  client_id BIGINT NOT NULL,
  financial_year_id BIGINT,
  return_period TEXT NOT NULL,
  return_type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Pending',
  filed_at TIMESTAMPTZ,
  arn TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (client_id, financial_year_id, return_period, return_type)
);

CREATE TABLE IF NOT EXISTS gst_activity_log (
  id BIGSERIAL PRIMARY KEY,
  workspace_id BIGINT,
  client_id BIGINT,
  financial_year_id BIGINT,
  return_period TEXT,
  action_type TEXT NOT NULL,
  entity_type TEXT,
  entity_id TEXT,
  status_from TEXT,
  status_to TEXT,
  severity TEXT,
  remarks TEXT,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS compliance_period_verifications (
  id BIGSERIAL PRIMARY KEY,
  client_id BIGINT NOT NULL,
  financial_year_id BIGINT NOT NULL,
  return_period TEXT NOT NULL,
  is_verified BOOLEAN NOT NULL DEFAULT FALSE,
  verified_by BIGINT,
  verified_at TIMESTAMPTZ,
  unverified_by BIGINT,
  unverified_at TIMESTAMPTZ,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (client_id, financial_year_id, return_period)
);

CREATE TABLE IF NOT EXISTS compliance_status_overrides (
  id BIGSERIAL PRIMARY KEY,
  client_id BIGINT NOT NULL,
  financial_year_id BIGINT NOT NULL,
  return_period TEXT NOT NULL,
  return_type TEXT NOT NULL,
  status TEXT NOT NULL,
  reason TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by BIGINT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (client_id, financial_year_id, return_period, return_type)
);

CREATE TABLE IF NOT EXISTS gstr1_books_tags (
  id BIGSERIAL PRIMARY KEY,
  client_id BIGINT NOT NULL,
  financial_year_id BIGINT,
  return_period TEXT,
  gstr1_id BIGINT,
  books_sales_id BIGINT,
  confidence NUMERIC(10,4),
  match_type TEXT,
  is_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS gstr2b_purchases_tags (
  id BIGSERIAL PRIMARY KEY,
  client_id BIGINT NOT NULL,
  financial_year_id BIGINT,
  return_period TEXT,
  gstr2b_id BIGINT,
  books_purchase_id BIGINT,
  confidence NUMERIC(10,4),
  match_type TEXT,
  is_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS einvoice_books_tags (
  id BIGSERIAL PRIMARY KEY,
  client_id BIGINT NOT NULL,
  financial_year_id BIGINT,
  return_period TEXT,
  einvoice_id BIGINT,
  books_sales_id BIGINT,
  confidence NUMERIC(10,4),
  match_type TEXT,
  is_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS gst_portal_download_files (
  id BIGSERIAL PRIMARY KEY,
  workspace_id BIGINT,
  client_id BIGINT NOT NULL,
  source_run_id TEXT,
  company_name TEXT,
  gstin TEXT NOT NULL DEFAULT '',
  financial_year TEXT NOT NULL DEFAULT '',
  return_period TEXT NOT NULL DEFAULT '',
  return_type TEXT NOT NULL,
  quarter TEXT,
  month TEXT,
  file_format TEXT,
  file_name TEXT NOT NULL,
  file_ext TEXT,
  content_type TEXT,
  file_size BIGINT NOT NULL DEFAULT 0,
  sha256 TEXT NOT NULL,
  local_file_path TEXT,
  file_content BYTEA NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  downloaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (client_id, gstin, financial_year, return_type, return_period, file_name, sha256)
);

CREATE TABLE IF NOT EXISTS books_import_batches (
  id BIGSERIAL PRIMARY KEY,
  workspace_id BIGINT,
  client_id BIGINT NOT NULL,
  financial_year_id BIGINT,
  module TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'staged',
  source TEXT,
  file_name TEXT,
  start_date DATE,
  end_date DATE,
  summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  applied_at TIMESTAMPTZ,
  created_by BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS books_import_staging_sales (
  id BIGSERIAL PRIMARY KEY,
  batch_id BIGINT NOT NULL,
  client_id BIGINT,
  workspace_id BIGINT,
  row_number INTEGER,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  validation_issues JSONB NOT NULL DEFAULT '[]'::jsonb,
  decision TEXT,
  final_status TEXT,
  final_result_id BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS books_import_staging_purchases (
  id BIGSERIAL PRIMARY KEY,
  batch_id BIGINT NOT NULL,
  client_id BIGINT,
  workspace_id BIGINT,
  row_number INTEGER,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  validation_issues JSONB NOT NULL DEFAULT '[]'::jsonb,
  decision TEXT,
  final_status TEXT,
  final_result_id BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS books_import_missing_items (
  id BIGSERIAL PRIMARY KEY,
  batch_id BIGINT NOT NULL,
  client_id BIGINT,
  workspace_id BIGINT,
  row_number INTEGER,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  reason TEXT,
  decision TEXT,
  final_status TEXT,
  final_result_id BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS books_import_transfer_items (
  id BIGSERIAL PRIMARY KEY,
  batch_id BIGINT NOT NULL,
  client_id BIGINT,
  workspace_id BIGINT,
  row_number INTEGER,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  source_details JSONB NOT NULL DEFAULT '{}'::jsonb,
  decision TEXT,
  final_status TEXT,
  final_result_id BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS books_import_update_snapshots (
  id BIGSERIAL PRIMARY KEY,
  batch_id BIGINT NOT NULL,
  module TEXT NOT NULL,
  record_id BIGINT NOT NULL,
  old_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS books_import_audit_log (
  id BIGSERIAL PRIMARY KEY,
  batch_id BIGINT,
  user_id BIGINT,
  client_id BIGINT,
  workspace_id BIGINT,
  action TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ims_actions (
  id BIGSERIAL PRIMARY KEY,
  client_id BIGINT NOT NULL,
  financial_year_id BIGINT,
  return_period TEXT,
  gstr2b_id BIGINT NOT NULL,
  action_status TEXT NOT NULL,
  approval_status TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (client_id, gstr2b_id)
);

CREATE TABLE IF NOT EXISTS ims_action_history (
  id BIGSERIAL PRIMARY KEY,
  action_id BIGINT,
  client_id BIGINT NOT NULL,
  financial_year_id BIGINT,
  return_period TEXT,
  gstr2b_id BIGINT,
  action_status TEXT,
  event_type TEXT NOT NULL,
  remarks TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ims_action_approval_requests (
  id BIGSERIAL PRIMARY KEY,
  client_id BIGINT NOT NULL,
  financial_year_id BIGINT,
  return_period TEXT,
  action_status TEXT NOT NULL,
  approval_status TEXT NOT NULL DEFAULT 'PENDING',
  record_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  remarks TEXT,
  requested_by BIGINT,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  decided_by BIGINT,
  decided_at TIMESTAMPTZ,
  decision_remarks TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS credit_ledger (
  id BIGSERIAL PRIMARY KEY,
  client_id BIGINT NOT NULL,
  financial_year_id BIGINT NOT NULL,
  return_period TEXT,
  gstin TEXT,
  ledger_date DATE,
  description TEXT,
  transaction_type TEXT,
  reference_number TEXT,
  igst NUMERIC(18,2) NOT NULL DEFAULT 0,
  cgst NUMERIC(18,2) NOT NULL DEFAULT 0,
  sgst NUMERIC(18,2) NOT NULL DEFAULT 0,
  cess NUMERIC(18,2) NOT NULL DEFAULT 0,
  balance NUMERIC(18,2) NOT NULL DEFAULT 0,
  is_frozen BOOLEAN NOT NULL DEFAULT FALSE,
  raw_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS cash_ledger (
  id BIGSERIAL PRIMARY KEY,
  client_id BIGINT NOT NULL,
  financial_year_id BIGINT NOT NULL,
  return_period TEXT,
  gstin TEXT,
  ledger_date DATE,
  description TEXT,
  transaction_type TEXT,
  reference_number TEXT,
  igst NUMERIC(18,2) NOT NULL DEFAULT 0,
  cgst NUMERIC(18,2) NOT NULL DEFAULT 0,
  sgst NUMERIC(18,2) NOT NULL DEFAULT 0,
  cess NUMERIC(18,2) NOT NULL DEFAULT 0,
  balance NUMERIC(18,2) NOT NULL DEFAULT 0,
  is_frozen BOOLEAN NOT NULL DEFAULT FALSE,
  raw_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS liability_ledger (
  id BIGSERIAL PRIMARY KEY,
  client_id BIGINT NOT NULL,
  financial_year_id BIGINT NOT NULL,
  return_period TEXT,
  gstin TEXT,
  ledger_date DATE,
  description TEXT,
  transaction_type TEXT,
  reference_number TEXT,
  igst NUMERIC(18,2) NOT NULL DEFAULT 0,
  cgst NUMERIC(18,2) NOT NULL DEFAULT 0,
  sgst NUMERIC(18,2) NOT NULL DEFAULT 0,
  cess NUMERIC(18,2) NOT NULL DEFAULT 0,
  balance NUMERIC(18,2) NOT NULL DEFAULT 0,
  is_frozen BOOLEAN NOT NULL DEFAULT FALSE,
  raw_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS gst_client_compliance_profiles (
  id BIGSERIAL PRIMARY KEY,
  client_id BIGINT NOT NULL UNIQUE,
  registration_type TEXT,
  filing_frequency TEXT,
  qrmp_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  iff_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  iff_months JSONB NOT NULL DEFAULT '[]'::jsonb,
  pmt06_required BOOLEAN NOT NULL DEFAULT FALSE,
  notes TEXT,
  created_by BIGINT,
  updated_by BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS gst_month_close_status (
  id BIGSERIAL PRIMARY KEY,
  client_id BIGINT NOT NULL,
  financial_year_id BIGINT NOT NULL,
  return_period TEXT NOT NULL,
  gstr1a_status TEXT,
  approval_status TEXT,
  frozen BOOLEAN NOT NULL DEFAULT FALSE,
  frozen_by BIGINT,
  frozen_at TIMESTAMPTZ,
  rollback_requested BOOLEAN NOT NULL DEFAULT FALSE,
  rollback_reason TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (client_id, financial_year_id, return_period)
);

CREATE TABLE IF NOT EXISTS gst_pmt06_challans (
  id BIGSERIAL PRIMARY KEY,
  client_id BIGINT NOT NULL,
  financial_year_id BIGINT NOT NULL,
  return_period TEXT NOT NULL,
  challan_status TEXT NOT NULL DEFAULT 'PENDING',
  challan_date DATE,
  challan_ref TEXT,
  amount NUMERIC(18,2) NOT NULL DEFAULT 0,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (client_id, financial_year_id, return_period)
);

CREATE TABLE IF NOT EXISTS gst_month_close_events (
  id BIGSERIAL PRIMARY KEY,
  client_id BIGINT NOT NULL,
  financial_year_id BIGINT,
  return_period TEXT,
  event_type TEXT NOT NULL,
  severity TEXT,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Existing databases may already have the sidecar-era tables with narrower
-- shapes. Keep this draft additive for those databases instead of relying only
-- on CREATE TABLE IF NOT EXISTS, which is skipped when a table already exists.
DO $edox$
DECLARE
  column_def record;
BEGIN
  FOR column_def IN
    SELECT *
    FROM (
      VALUES
        ('users', 'username', 'TEXT'),
        ('users', 'role', 'TEXT'),
        ('users', 'password_hash', 'TEXT'),
        ('workspaces', 'slug', 'TEXT'),
        ('workspaces', 'owner_user_id', 'BIGINT'),
        ('workspaces', 'status', 'TEXT NOT NULL DEFAULT ''active'''),
        ('workspace_members', 'updated_at', 'TIMESTAMPTZ NOT NULL DEFAULT NOW()'),
        ('clients', 'pan', 'TEXT'),
        ('clients', 'filing_frequency', 'TEXT'),
        ('financial_years', 'workspace_id', 'BIGINT'),
        ('financial_years', 'updated_at', 'TIMESTAMPTZ NOT NULL DEFAULT NOW()'),
        ('client_gstins', 'workspace_id', 'BIGINT'),
        ('client_gstins', 'legal_name', 'TEXT'),
        ('client_gstins', 'registration_type', 'TEXT'),
        ('uploads', 'workspace_id', 'BIGINT'),
        ('uploads', 'return_type', 'TEXT'),
        ('uploads', 'source_type', 'TEXT'),
        ('uploads', 'file_path', 'TEXT'),
        ('uploads', 'row_count', 'INTEGER NOT NULL DEFAULT 0'),
        ('uploads', 'error_count', 'INTEGER NOT NULL DEFAULT 0'),
        ('uploads', 'uploaded_by', 'BIGINT'),
        ('uploads', 'uploaded_at', 'TIMESTAMPTZ NOT NULL DEFAULT NOW()'),
        ('uploads', 'updated_at', 'TIMESTAMPTZ NOT NULL DEFAULT NOW()'),
        ('gstr1_data', 'workspace_id', 'BIGINT'),
        ('gstr1_data', 'gstin', 'TEXT'),
        ('gstr1_data', 'note_number', 'TEXT'),
        ('gstr1_data', 'note_date', 'DATE'),
        ('gstr1_data', 'customer_name', 'TEXT'),
        ('gstr1_data', 'customer_gstin', 'TEXT'),
        ('gstr1_data', 'total_tax', 'NUMERIC(18,2) NOT NULL DEFAULT 0'),
        ('gstr1_data', 'source_type', 'TEXT'),
        ('gstr1_data', 'updated_at', 'TIMESTAMPTZ NOT NULL DEFAULT NOW()'),
        ('gstr2b_data', 'workspace_id', 'BIGINT'),
        ('gstr2b_data', 'gstin', 'TEXT'),
        ('gstr2b_data', 'total_tax', 'NUMERIC(18,2) NOT NULL DEFAULT 0'),
        ('gstr2b_data', 'itc_available', 'TEXT'),
        ('gstr2b_data', 'updated_at', 'TIMESTAMPTZ NOT NULL DEFAULT NOW()'),
        ('gstr3b_data', 'workspace_id', 'BIGINT'),
        ('gstr3b_data', 'taxable_value', 'NUMERIC(18,2) NOT NULL DEFAULT 0'),
        ('gstr3b_data', 'inward_taxable_value', 'NUMERIC(18,2) NOT NULL DEFAULT 0'),
        ('gstr3b_data', 'igst', 'NUMERIC(18,2) NOT NULL DEFAULT 0'),
        ('gstr3b_data', 'cgst', 'NUMERIC(18,2) NOT NULL DEFAULT 0'),
        ('gstr3b_data', 'sgst', 'NUMERIC(18,2) NOT NULL DEFAULT 0'),
        ('gstr3b_data', 'cess', 'NUMERIC(18,2) NOT NULL DEFAULT 0'),
        ('gstr3b_data', 'raw_data', 'JSONB NOT NULL DEFAULT ''{}''::jsonb'),
        ('e_invoice_data', 'workspace_id', 'BIGINT'),
        ('e_invoice_data', 'gstin', 'TEXT'),
        ('e_invoice_data', 'customer_name', 'TEXT'),
        ('e_invoice_data', 'customer_gstin', 'TEXT'),
        ('e_invoice_data', 'source_type', 'TEXT'),
        ('e_invoice_data', 'updated_at', 'TIMESTAMPTZ NOT NULL DEFAULT NOW()'),
        ('books_sales', 'workspace_id', 'BIGINT'),
        ('books_sales', 'gstin', 'TEXT'),
        ('books_sales', 'raw_data', 'JSONB NOT NULL DEFAULT ''{}''::jsonb'),
        ('books_sales', 'updated_at', 'TIMESTAMPTZ NOT NULL DEFAULT NOW()'),
        ('books_purchases', 'workspace_id', 'BIGINT'),
        ('books_purchases', 'gstin', 'TEXT'),
        ('books_purchases', 'voucher_reference', 'TEXT'),
        ('books_purchases', 'raw_data', 'JSONB NOT NULL DEFAULT ''{}''::jsonb'),
        ('books_purchases', 'updated_at', 'TIMESTAMPTZ NOT NULL DEFAULT NOW()'),
        ('gst_filing_summary', 'workspace_id', 'BIGINT'),
        ('gst_filing_summary', 'status', 'TEXT NOT NULL DEFAULT ''Pending'''),
        ('gst_filing_summary', 'filed_at', 'TIMESTAMPTZ'),
        ('gst_filing_summary', 'metadata', 'JSONB NOT NULL DEFAULT ''{}''::jsonb'),
        ('gst_activity_log', 'workspace_id', 'BIGINT'),
        ('gst_activity_log', 'return_period', 'TEXT'),
        ('gst_activity_log', 'entity_id', 'TEXT'),
        ('gst_activity_log', 'status_from', 'TEXT'),
        ('gst_activity_log', 'status_to', 'TEXT'),
        ('gst_activity_log', 'remarks', 'TEXT'),
        ('gst_activity_log', 'metadata', 'JSONB NOT NULL DEFAULT ''{}''::jsonb'),
        ('compliance_status_overrides', 'return_type', 'TEXT'),
        ('compliance_status_overrides', 'status', 'TEXT'),
        ('compliance_status_overrides', 'metadata', 'JSONB NOT NULL DEFAULT ''{}''::jsonb'),
        ('compliance_status_overrides', 'created_by', 'BIGINT'),
        ('compliance_status_overrides', 'updated_by', 'BIGINT'),
        ('gstr1_books_tags', 'return_period', 'TEXT'),
        ('gstr1_books_tags', 'confidence', 'NUMERIC(10,4)'),
        ('gstr1_books_tags', 'metadata', 'JSONB NOT NULL DEFAULT ''{}''::jsonb'),
        ('gstr1_books_tags', 'created_by', 'BIGINT'),
        ('gstr1_books_tags', 'created_at', 'TIMESTAMPTZ NOT NULL DEFAULT NOW()'),
        ('gstr1_books_tags', 'updated_at', 'TIMESTAMPTZ NOT NULL DEFAULT NOW()'),
        ('gstr2b_purchases_tags', 'return_period', 'TEXT'),
        ('gstr2b_purchases_tags', 'books_purchase_id', 'BIGINT'),
        ('gstr2b_purchases_tags', 'confidence', 'NUMERIC(10,4)'),
        ('gstr2b_purchases_tags', 'metadata', 'JSONB NOT NULL DEFAULT ''{}''::jsonb'),
        ('gstr2b_purchases_tags', 'created_by', 'BIGINT'),
        ('gstr2b_purchases_tags', 'created_at', 'TIMESTAMPTZ NOT NULL DEFAULT NOW()'),
        ('gstr2b_purchases_tags', 'updated_at', 'TIMESTAMPTZ NOT NULL DEFAULT NOW()'),
        ('einvoice_books_tags', 'return_period', 'TEXT'),
        ('einvoice_books_tags', 'confidence', 'NUMERIC(10,4)'),
        ('einvoice_books_tags', 'metadata', 'JSONB NOT NULL DEFAULT ''{}''::jsonb'),
        ('einvoice_books_tags', 'created_by', 'BIGINT'),
        ('einvoice_books_tags', 'created_at', 'TIMESTAMPTZ NOT NULL DEFAULT NOW()'),
        ('einvoice_books_tags', 'updated_at', 'TIMESTAMPTZ NOT NULL DEFAULT NOW()'),
        ('books_import_batches', 'workspace_id', 'BIGINT'),
        ('books_import_batches', 'source', 'TEXT'),
        ('books_import_batches', 'file_name', 'TEXT'),
        ('books_import_batches', 'summary', 'JSONB NOT NULL DEFAULT ''{}''::jsonb'),
        ('books_import_batches', 'metadata', 'JSONB NOT NULL DEFAULT ''{}''::jsonb'),
        ('books_import_batches', 'created_by', 'BIGINT'),
        ('books_import_batches', 'updated_at', 'TIMESTAMPTZ NOT NULL DEFAULT NOW()'),
        ('books_import_staging_sales', 'client_id', 'BIGINT'),
        ('books_import_staging_sales', 'workspace_id', 'BIGINT'),
        ('books_import_staging_sales', 'payload', 'JSONB NOT NULL DEFAULT ''{}''::jsonb'),
        ('books_import_staging_sales', 'validation_issues', 'JSONB NOT NULL DEFAULT ''[]''::jsonb'),
        ('books_import_staging_purchases', 'client_id', 'BIGINT'),
        ('books_import_staging_purchases', 'workspace_id', 'BIGINT'),
        ('books_import_staging_purchases', 'payload', 'JSONB NOT NULL DEFAULT ''{}''::jsonb'),
        ('books_import_staging_purchases', 'validation_issues', 'JSONB NOT NULL DEFAULT ''[]''::jsonb'),
        ('books_import_missing_items', 'client_id', 'BIGINT'),
        ('books_import_missing_items', 'workspace_id', 'BIGINT'),
        ('books_import_missing_items', 'row_number', 'INTEGER'),
        ('books_import_missing_items', 'payload', 'JSONB NOT NULL DEFAULT ''{}''::jsonb'),
        ('books_import_missing_items', 'reason', 'TEXT'),
        ('books_import_missing_items', 'final_result_id', 'BIGINT'),
        ('books_import_transfer_items', 'client_id', 'BIGINT'),
        ('books_import_transfer_items', 'workspace_id', 'BIGINT'),
        ('books_import_transfer_items', 'payload', 'JSONB NOT NULL DEFAULT ''{}''::jsonb'),
        ('books_import_transfer_items', 'final_result_id', 'BIGINT'),
        ('books_import_update_snapshots', 'record_id', 'BIGINT'),
        ('ims_actions', 'return_period', 'TEXT'),
        ('ims_actions', 'approval_status', 'TEXT'),
        ('ims_actions', 'metadata', 'JSONB NOT NULL DEFAULT ''{}''::jsonb'),
        ('ims_actions', 'created_by', 'BIGINT'),
        ('ims_action_history', 'action_id', 'BIGINT'),
        ('ims_action_history', 'return_period', 'TEXT'),
        ('ims_action_history', 'action_status', 'TEXT'),
        ('ims_action_history', 'event_type', 'TEXT'),
        ('ims_action_history', 'remarks', 'TEXT'),
        ('ims_action_history', 'metadata', 'JSONB NOT NULL DEFAULT ''{}''::jsonb'),
        ('ims_action_history', 'created_by', 'BIGINT'),
        ('ims_action_approval_requests', 'return_period', 'TEXT'),
        ('ims_action_approval_requests', 'remarks', 'TEXT'),
        ('ims_action_approval_requests', 'decided_by', 'BIGINT'),
        ('ims_action_approval_requests', 'decided_at', 'TIMESTAMPTZ'),
        ('ims_action_approval_requests', 'decision_remarks', 'TEXT'),
        ('ims_action_approval_requests', 'metadata', 'JSONB NOT NULL DEFAULT ''{}''::jsonb'),
        ('credit_ledger', 'return_period', 'TEXT'),
        ('credit_ledger', 'ledger_date', 'DATE'),
        ('credit_ledger', 'reference_number', 'TEXT'),
        ('credit_ledger', 'igst', 'NUMERIC(18,2) NOT NULL DEFAULT 0'),
        ('credit_ledger', 'cgst', 'NUMERIC(18,2) NOT NULL DEFAULT 0'),
        ('credit_ledger', 'sgst', 'NUMERIC(18,2) NOT NULL DEFAULT 0'),
        ('credit_ledger', 'cess', 'NUMERIC(18,2) NOT NULL DEFAULT 0'),
        ('credit_ledger', 'balance', 'NUMERIC(18,2) NOT NULL DEFAULT 0'),
        ('credit_ledger', 'raw_data', 'JSONB NOT NULL DEFAULT ''{}''::jsonb'),
        ('cash_ledger', 'return_period', 'TEXT'),
        ('cash_ledger', 'ledger_date', 'DATE'),
        ('cash_ledger', 'reference_number', 'TEXT'),
        ('cash_ledger', 'igst', 'NUMERIC(18,2) NOT NULL DEFAULT 0'),
        ('cash_ledger', 'cgst', 'NUMERIC(18,2) NOT NULL DEFAULT 0'),
        ('cash_ledger', 'sgst', 'NUMERIC(18,2) NOT NULL DEFAULT 0'),
        ('cash_ledger', 'cess', 'NUMERIC(18,2) NOT NULL DEFAULT 0'),
        ('cash_ledger', 'balance', 'NUMERIC(18,2) NOT NULL DEFAULT 0'),
        ('cash_ledger', 'raw_data', 'JSONB NOT NULL DEFAULT ''{}''::jsonb'),
        ('liability_ledger', 'return_period', 'TEXT'),
        ('liability_ledger', 'ledger_date', 'DATE'),
        ('liability_ledger', 'description', 'TEXT'),
        ('liability_ledger', 'transaction_type', 'TEXT'),
        ('liability_ledger', 'reference_number', 'TEXT'),
        ('liability_ledger', 'igst', 'NUMERIC(18,2) NOT NULL DEFAULT 0'),
        ('liability_ledger', 'cgst', 'NUMERIC(18,2) NOT NULL DEFAULT 0'),
        ('liability_ledger', 'sgst', 'NUMERIC(18,2) NOT NULL DEFAULT 0'),
        ('liability_ledger', 'cess', 'NUMERIC(18,2) NOT NULL DEFAULT 0'),
        ('liability_ledger', 'balance', 'NUMERIC(18,2) NOT NULL DEFAULT 0'),
        ('liability_ledger', 'raw_data', 'JSONB NOT NULL DEFAULT ''{}''::jsonb'),
        ('gst_month_close_status', 'frozen', 'BOOLEAN NOT NULL DEFAULT FALSE'),
        ('gst_month_close_status', 'rollback_requested', 'BOOLEAN NOT NULL DEFAULT FALSE'),
        ('gst_month_close_status', 'rollback_reason', 'TEXT'),
        ('gst_month_close_status', 'metadata', 'JSONB NOT NULL DEFAULT ''{}''::jsonb'),
        ('gst_pmt06_challans', 'metadata', 'JSONB NOT NULL DEFAULT ''{}''::jsonb')
    ) AS v(table_name, column_name, ddl)
  LOOP
    IF to_regclass(format('public.%I', column_def.table_name)) IS NOT NULL
       AND NOT EXISTS (
         SELECT 1
         FROM information_schema.columns
         WHERE table_schema = 'public'
           AND table_name = column_def.table_name
           AND column_name = column_def.column_name
       ) THEN
      EXECUTE format(
        'ALTER TABLE public.%I ADD COLUMN %I %s',
        column_def.table_name,
        column_def.column_name,
        column_def.ddl
      );
    END IF;
  END LOOP;
END
$edox$;

CREATE INDEX IF NOT EXISTS idx_clients_workspace ON clients (workspace_id);
CREATE INDEX IF NOT EXISTS idx_financial_years_client ON financial_years (client_id);
CREATE INDEX IF NOT EXISTS idx_client_gstins_client ON client_gstins (client_id);
CREATE INDEX IF NOT EXISTS idx_uploads_client_period ON uploads (client_id, financial_year_id, return_period);
CREATE INDEX IF NOT EXISTS idx_upload_validations_upload ON upload_validations (upload_id);
CREATE INDEX IF NOT EXISTS idx_gstr1_client_period ON gstr1_data (client_id, financial_year_id, return_period);
CREATE INDEX IF NOT EXISTS idx_gstr2b_client_period ON gstr2b_data (client_id, financial_year_id, return_period);
CREATE INDEX IF NOT EXISTS idx_gstr2b_ims_status ON gstr2b_data (client_id, financial_year_id, ims_status);
CREATE INDEX IF NOT EXISTS idx_gstr3b_client_period ON gstr3b_data (client_id, financial_year_id, return_period);
CREATE INDEX IF NOT EXISTS idx_einvoice_client_period ON e_invoice_data (client_id, financial_year_id, return_period);
CREATE INDEX IF NOT EXISTS idx_books_sales_client_period ON books_sales (client_id, financial_year_id, return_period);
CREATE INDEX IF NOT EXISTS idx_books_purchases_client_period ON books_purchases (client_id, financial_year_id, return_period);
CREATE INDEX IF NOT EXISTS idx_gst_activity_log_client ON gst_activity_log (client_id, financial_year_id, return_period);
CREATE INDEX IF NOT EXISTS idx_gst_portal_download_files_scope ON gst_portal_download_files (workspace_id, client_id, return_type, return_period);
CREATE INDEX IF NOT EXISTS idx_books_import_batches_client ON books_import_batches (client_id, financial_year_id, module, status);
CREATE INDEX IF NOT EXISTS idx_books_import_staging_sales_batch ON books_import_staging_sales (batch_id);
CREATE INDEX IF NOT EXISTS idx_books_import_staging_purchases_batch ON books_import_staging_purchases (batch_id);
CREATE INDEX IF NOT EXISTS idx_books_import_missing_batch ON books_import_missing_items (batch_id);
CREATE INDEX IF NOT EXISTS idx_books_import_transfer_batch ON books_import_transfer_items (batch_id);
CREATE INDEX IF NOT EXISTS idx_books_import_snapshots_batch ON books_import_update_snapshots (batch_id);
CREATE INDEX IF NOT EXISTS idx_ims_actions_client_period ON ims_actions (client_id, financial_year_id, return_period);
CREATE INDEX IF NOT EXISTS idx_ims_approvals_client_period ON ims_action_approval_requests (client_id, financial_year_id, return_period, approval_status);
CREATE INDEX IF NOT EXISTS idx_credit_ledger_client_period ON credit_ledger (client_id, financial_year_id, return_period);
CREATE INDEX IF NOT EXISTS idx_cash_ledger_client_period ON cash_ledger (client_id, financial_year_id, return_period);
CREATE INDEX IF NOT EXISTS idx_liability_ledger_client_period ON liability_ledger (client_id, financial_year_id, return_period);
CREATE INDEX IF NOT EXISTS idx_gst_month_close_status_scope ON gst_month_close_status (client_id, financial_year_id, return_period);
CREATE INDEX IF NOT EXISTS idx_gst_month_close_events_scope ON gst_month_close_events (client_id, financial_year_id, return_period);

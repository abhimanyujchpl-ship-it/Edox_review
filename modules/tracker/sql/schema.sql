CREATE TABLE IF NOT EXISTS tracker_rents (
  id UUID PRIMARY KEY,
  party_name TEXT NOT NULL,
  address TEXT NOT NULL,
  location TEXT NOT NULL,
  agreement_date DATE NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  deposit NUMERIC(18,2) NOT NULL DEFAULT 0,
  rent_per_month NUMERIC(18,2) NOT NULL DEFAULT 0,
  increment_percent NUMERIC(10,2) NOT NULL DEFAULT 0,
  attachments JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tracker_rents_party_name
ON tracker_rents (LOWER(party_name));

CREATE TABLE IF NOT EXISTS tracker_insurance (LIKE tracker_rents INCLUDING ALL);
CREATE TABLE IF NOT EXISTS tracker_prepaid_expenses (LIKE tracker_rents INCLUDING ALL);
CREATE TABLE IF NOT EXISTS tracker_loans (LIKE tracker_rents INCLUDING ALL);
CREATE TABLE IF NOT EXISTS tracker_investments (LIKE tracker_rents INCLUDING ALL);
CREATE TABLE IF NOT EXISTS tracker_deposits (LIKE tracker_rents INCLUDING ALL);
CREATE TABLE IF NOT EXISTS tracker_share_capital (LIKE tracker_rents INCLUDING ALL);
CREATE TABLE IF NOT EXISTS tracker_provisions (LIKE tracker_rents INCLUDING ALL);

CREATE TABLE IF NOT EXISTS tracker_module_records (
  id UUID PRIMARY KEY,
  module_key TEXT NOT NULL,
  import_key TEXT NOT NULL,
  start_date DATE,
  end_date DATE,
  amount NUMERIC(18,2) NOT NULL DEFAULT 0,
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  attachments JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (module_key, import_key)
);

CREATE INDEX IF NOT EXISTS idx_tracker_module_records_module_key
ON tracker_module_records (module_key);

CREATE TABLE IF NOT EXISTS tracker_upload_batches (
  id UUID PRIMARY KEY,
  module_key TEXT NOT NULL,
  file_name TEXT NOT NULL DEFAULT '',
  file_type TEXT NOT NULL DEFAULT '',
  file_size BIGINT NOT NULL DEFAULT 0,
  module_name TEXT NOT NULL DEFAULT '',
  uploaded_by TEXT NOT NULL DEFAULT '',
  total_rows INTEGER NOT NULL DEFAULT 0,
  success_rows INTEGER NOT NULL DEFAULT 0,
  failed_rows INTEGER NOT NULL DEFAULT 0,
  duplicate_rows INTEGER NOT NULL DEFAULT 0,
  skipped_rows INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'Completed',
  error_summary TEXT NOT NULL DEFAULT '',
  validation_status TEXT NOT NULL DEFAULT '',
  source_rows JSONB NOT NULL DEFAULT '[]'::jsonb,
  failed_row_details JSONB NOT NULL DEFAULT '[]'::jsonb,
  result_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_tracker_upload_batches_module_key_created_at
ON tracker_upload_batches (module_key, created_at DESC);

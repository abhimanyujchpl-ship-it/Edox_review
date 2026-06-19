-- Tracker domain schema.
-- Drafted for the Spring Boot/Flyway migration path.
-- This migration is intentionally idempotent so it can be reviewed against an
-- existing database before Flyway baseline adoption.

CREATE TABLE IF NOT EXISTS tracker_entities (
  id UUID PRIMARY KEY,
  license_id INTEGER,
  platform_company_id INTEGER,
  entity_name TEXT NOT NULL,
  entity_code TEXT,
  financial_year TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  created_by INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE tracker_entities
  ADD COLUMN IF NOT EXISTS license_id INTEGER,
  ADD COLUMN IF NOT EXISTS platform_company_id INTEGER,
  ADD COLUMN IF NOT EXISTS entity_name TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS entity_code TEXT,
  ADD COLUMN IF NOT EXISTS financial_year TEXT,
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS created_by INTEGER,
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

DO $$
BEGIN
  IF to_regclass('public.workspace_licenses') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1
       FROM pg_constraint
       WHERE conname = 'fk_tracker_entities_license_id_workspace'
         AND conrelid = 'public.tracker_entities'::regclass
     ) THEN
    ALTER TABLE tracker_entities
      ADD CONSTRAINT fk_tracker_entities_license_id_workspace
      FOREIGN KEY (license_id)
      REFERENCES workspace_licenses(id);
  END IF;
END $$;

DO $$
BEGIN
  IF to_regclass('public.global_users') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1
       FROM pg_constraint
       WHERE conname = 'fk_tracker_entities_created_by_user'
         AND conrelid = 'public.tracker_entities'::regclass
     ) THEN
    ALTER TABLE tracker_entities
      ADD CONSTRAINT fk_tracker_entities_created_by_user
      FOREIGN KEY (created_by)
      REFERENCES global_users(id);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_tracker_entities_license_id
ON tracker_entities (license_id);

CREATE INDEX IF NOT EXISTS idx_tracker_entities_status
ON tracker_entities (status);

CREATE INDEX IF NOT EXISTS idx_tracker_entities_license_status
ON tracker_entities (license_id, status);

CREATE TABLE IF NOT EXISTS tracker_rents (
  id UUID PRIMARY KEY,
  entity_id UUID REFERENCES tracker_entities(id),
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

ALTER TABLE tracker_rents
  ADD COLUMN IF NOT EXISTS entity_id UUID REFERENCES tracker_entities(id);

CREATE INDEX IF NOT EXISTS idx_tracker_rents_party_name
ON tracker_rents (LOWER(party_name));

CREATE INDEX IF NOT EXISTS idx_tracker_rents_entity_id
ON tracker_rents (entity_id);

-- Legacy LIKE tables are retained for parity checks. Active generic modules use
-- tracker_module_records.
CREATE TABLE IF NOT EXISTS tracker_insurance (LIKE tracker_rents INCLUDING ALL);
CREATE TABLE IF NOT EXISTS tracker_prepaid_expenses (LIKE tracker_rents INCLUDING ALL);
CREATE TABLE IF NOT EXISTS tracker_loans (LIKE tracker_rents INCLUDING ALL);
CREATE TABLE IF NOT EXISTS tracker_investments (LIKE tracker_rents INCLUDING ALL);
CREATE TABLE IF NOT EXISTS tracker_deposits (LIKE tracker_rents INCLUDING ALL);
CREATE TABLE IF NOT EXISTS tracker_share_capital (LIKE tracker_rents INCLUDING ALL);
CREATE TABLE IF NOT EXISTS tracker_provisions (LIKE tracker_rents INCLUDING ALL);
CREATE TABLE IF NOT EXISTS tracker_fixed_asset_register (LIKE tracker_rents INCLUDING ALL);

ALTER TABLE tracker_insurance
  ADD COLUMN IF NOT EXISTS entity_id UUID REFERENCES tracker_entities(id);

ALTER TABLE tracker_prepaid_expenses
  ADD COLUMN IF NOT EXISTS entity_id UUID REFERENCES tracker_entities(id);

ALTER TABLE tracker_loans
  ADD COLUMN IF NOT EXISTS entity_id UUID REFERENCES tracker_entities(id);

ALTER TABLE tracker_investments
  ADD COLUMN IF NOT EXISTS entity_id UUID REFERENCES tracker_entities(id);

ALTER TABLE tracker_deposits
  ADD COLUMN IF NOT EXISTS entity_id UUID REFERENCES tracker_entities(id);

ALTER TABLE tracker_share_capital
  ADD COLUMN IF NOT EXISTS entity_id UUID REFERENCES tracker_entities(id);

ALTER TABLE tracker_provisions
  ADD COLUMN IF NOT EXISTS entity_id UUID REFERENCES tracker_entities(id);

ALTER TABLE tracker_fixed_asset_register
  ADD COLUMN IF NOT EXISTS entity_id UUID REFERENCES tracker_entities(id);

CREATE TABLE IF NOT EXISTS tracker_module_records (
  id UUID PRIMARY KEY,
  entity_id UUID REFERENCES tracker_entities(id),
  module_key TEXT NOT NULL,
  import_key TEXT NOT NULL,
  start_date DATE,
  end_date DATE,
  amount NUMERIC(18,2) NOT NULL DEFAULT 0,
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  row_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  attachments JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE tracker_module_records
  ADD COLUMN IF NOT EXISTS entity_id UUID REFERENCES tracker_entities(id),
  ADD COLUMN IF NOT EXISTS row_data JSONB NOT NULL DEFAULT '{}'::jsonb;

UPDATE tracker_module_records
SET row_data = COALESCE(NULLIF(row_data, '{}'::jsonb), data, '{}'::jsonb)
WHERE row_data = '{}'::jsonb OR row_data IS NULL;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'tracker_module_records_module_key_import_key_key'
      AND conrelid = 'public.tracker_module_records'::regclass
  ) THEN
    ALTER TABLE tracker_module_records
      DROP CONSTRAINT tracker_module_records_module_key_import_key_key;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_tracker_module_records_entity_module_import_key
ON tracker_module_records (entity_id, module_key, import_key);

CREATE INDEX IF NOT EXISTS idx_tracker_module_records_entity_id
ON tracker_module_records (entity_id);

CREATE INDEX IF NOT EXISTS idx_tracker_module_records_module_key
ON tracker_module_records (module_key);

CREATE INDEX IF NOT EXISTS idx_tracker_module_records_entity_module
ON tracker_module_records (entity_id, module_key);

CREATE TABLE IF NOT EXISTS tracker_upload_batches (
  id UUID PRIMARY KEY,
  entity_id UUID REFERENCES tracker_entities(id),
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

ALTER TABLE tracker_upload_batches
  ADD COLUMN IF NOT EXISTS entity_id UUID REFERENCES tracker_entities(id);

CREATE INDEX IF NOT EXISTS idx_tracker_upload_batches_module_key_created_at
ON tracker_upload_batches (module_key, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_tracker_upload_batches_entity_id
ON tracker_upload_batches (entity_id);

CREATE TABLE IF NOT EXISTS fixed_assets (
  id UUID PRIMARY KEY,
  entity_id UUID NOT NULL REFERENCES tracker_entities(id),
  asset_no TEXT,
  asset_code TEXT,
  vendor_code TEXT,
  vendor_name TEXT,
  vendor_code_mode TEXT NOT NULL DEFAULT 'AUTO',
  category TEXT,
  asset_category_id UUID,
  sub_category TEXT,
  schedule_iii_name TEXT,
  description TEXT,
  account_date DATE,
  capitalised_date DATE,
  uploaded_by TEXT,
  upload_mode TEXT NOT NULL DEFAULT 'MANUAL',
  location_id UUID,
  location TEXT,
  cost_centre_id UUID,
  cost_centre_name TEXT,
  person_in_charge TEXT,
  supplier_name TEXT,
  invoice_number TEXT,
  invoice_date DATE,
  taxable_amount NUMERIC(18,2) NOT NULL DEFAULT 0,
  gst_amount NUMERIC(18,2) NOT NULL DEFAULT 0,
  invoice_value NUMERIC(18,2) NOT NULL DEFAULT 0,
  depreciable_base TEXT NOT NULL DEFAULT 'WITH_GST',
  cost NUMERIC(18,2) NOT NULL DEFAULT 0,
  gst NUMERIC(18,2) NOT NULL DEFAULT 0,
  total_value NUMERIC(18,2) NOT NULL DEFAULT 0,
  purchase_date DATE,
  capitalisation_date DATE,
  useful_life NUMERIC(10,2),
  useful_life_months INTEGER,
  residual_value NUMERIC(18,2),
  depreciation_rate NUMERIC(10,4),
  accumulated_depreciation NUMERIC(18,2) NOT NULL DEFAULT 0,
  net_value NUMERIC(18,2) NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'Active',
  gst_claimed BOOLEAN NOT NULL DEFAULT TRUE,
  depreciation_method TEXT NOT NULL DEFAULT 'SLM',
  disposal_date DATE,
  sale_date DATE,
  is_asset_sold BOOLEAN NOT NULL DEFAULT FALSE,
  sale_value NUMERIC(18,2) NOT NULL DEFAULT 0,
  residual_rate_percent NUMERIC(10,4) NOT NULL DEFAULT 5,
  depreciation_end_date DATE,
  asset_condition TEXT NOT NULL DEFAULT 'Good',
  asset_ledger_name TEXT,
  remarks TEXT,
  assigned_to TEXT,
  notes TEXT,
  attachments JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE fixed_assets
  ADD COLUMN IF NOT EXISTS attachments JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS gst_claimed BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS depreciation_method TEXT NOT NULL DEFAULT 'SLM',
  ADD COLUMN IF NOT EXISTS residual_rate_percent NUMERIC(10,4) NOT NULL DEFAULT 5,
  ADD COLUMN IF NOT EXISTS depreciation_end_date DATE,
  ADD COLUMN IF NOT EXISTS disposal_date DATE,
  ADD COLUMN IF NOT EXISTS sale_value NUMERIC(18,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS purchase_date DATE,
  ADD COLUMN IF NOT EXISTS asset_condition TEXT NOT NULL DEFAULT 'Good',
  ADD COLUMN IF NOT EXISTS assigned_to TEXT,
  ADD COLUMN IF NOT EXISTS notes TEXT,
  ADD COLUMN IF NOT EXISTS vendor_code TEXT,
  ADD COLUMN IF NOT EXISTS vendor_name TEXT,
  ADD COLUMN IF NOT EXISTS vendor_code_mode TEXT NOT NULL DEFAULT 'AUTO',
  ADD COLUMN IF NOT EXISTS account_date DATE,
  ADD COLUMN IF NOT EXISTS capitalised_date DATE,
  ADD COLUMN IF NOT EXISTS uploaded_by TEXT,
  ADD COLUMN IF NOT EXISTS upload_mode TEXT NOT NULL DEFAULT 'MANUAL',
  ADD COLUMN IF NOT EXISTS asset_category_id UUID,
  ADD COLUMN IF NOT EXISTS taxable_amount NUMERIC(18,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS gst_amount NUMERIC(18,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS invoice_value NUMERIC(18,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS depreciable_base TEXT NOT NULL DEFAULT 'WITH_GST',
  ADD COLUMN IF NOT EXISTS location_id UUID,
  ADD COLUMN IF NOT EXISTS cost_centre_id UUID,
  ADD COLUMN IF NOT EXISTS cost_centre_name TEXT,
  ADD COLUMN IF NOT EXISTS useful_life_months INTEGER,
  ADD COLUMN IF NOT EXISTS asset_ledger_name TEXT,
  ADD COLUMN IF NOT EXISTS is_asset_sold BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS sale_date DATE,
  ADD COLUMN IF NOT EXISTS remarks TEXT;

CREATE INDEX IF NOT EXISTS idx_fixed_assets_entity_id
ON fixed_assets (entity_id);

CREATE UNIQUE INDEX IF NOT EXISTS ux_fixed_assets_entity_asset_no
ON fixed_assets (entity_id, lower(asset_no))
WHERE asset_no IS NOT NULL AND btrim(asset_no) <> '';

CREATE TABLE IF NOT EXISTS fixed_asset_vendor_master (
  id UUID PRIMARY KEY,
  entity_id UUID NOT NULL REFERENCES tracker_entities(id) ON DELETE CASCADE,
  vendor_code TEXT NOT NULL,
  vendor_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS fixed_asset_location_master (
  id UUID PRIMARY KEY,
  entity_id UUID NOT NULL REFERENCES tracker_entities(id) ON DELETE CASCADE,
  location_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS fixed_asset_cost_centre_master (
  id UUID PRIMARY KEY,
  entity_id UUID NOT NULL REFERENCES tracker_entities(id) ON DELETE CASCADE,
  cost_centre_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_fixed_asset_vendor_master_entity_code
ON fixed_asset_vendor_master (entity_id, lower(vendor_code));

CREATE UNIQUE INDEX IF NOT EXISTS ux_fixed_asset_vendor_master_entity_name
ON fixed_asset_vendor_master (entity_id, lower(vendor_name));

CREATE UNIQUE INDEX IF NOT EXISTS ux_fixed_asset_location_master_entity_name
ON fixed_asset_location_master (entity_id, lower(location_name));

CREATE UNIQUE INDEX IF NOT EXISTS ux_fixed_asset_cost_centre_master_entity_name
ON fixed_asset_cost_centre_master (entity_id, lower(cost_centre_name));

CREATE TABLE IF NOT EXISTS fixed_asset_useful_life_master (
  id UUID PRIMARY KEY,
  entity_id UUID NOT NULL REFERENCES tracker_entities(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  useful_life_years NUMERIC(12,4) NOT NULL CHECK (useful_life_years > 0),
  depreciation_rate NUMERIC(12,6) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (entity_id, name)
);

CREATE TABLE IF NOT EXISTS fixed_asset_class_master (
  id UUID PRIMARY KEY,
  entity_id UUID NOT NULL REFERENCES tracker_entities(id) ON DELETE CASCADE,
  class_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (entity_id, class_name)
);

CREATE TABLE IF NOT EXISTS fixed_asset_group_master (
  id UUID PRIMARY KEY,
  entity_id UUID NOT NULL REFERENCES tracker_entities(id) ON DELETE CASCADE,
  class_id UUID NOT NULL REFERENCES fixed_asset_class_master(id) ON DELETE CASCADE,
  group_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (entity_id, class_id, group_name)
);

CREATE INDEX IF NOT EXISTS idx_fixed_asset_useful_life_master_entity
ON fixed_asset_useful_life_master (entity_id);

CREATE INDEX IF NOT EXISTS idx_fixed_asset_class_master_entity
ON fixed_asset_class_master (entity_id);

CREATE INDEX IF NOT EXISTS idx_fixed_asset_group_master_entity
ON fixed_asset_group_master (entity_id);

CREATE TABLE IF NOT EXISTS fixed_asset_schedule_master (
  id UUID PRIMARY KEY,
  entity_id UUID NOT NULL REFERENCES tracker_entities(id) ON DELETE CASCADE,
  asset_category TEXT NOT NULL,
  asset_sub_category TEXT NOT NULL,
  schedule_iii_name TEXT NOT NULL,
  useful_life_years NUMERIC(12,4) NOT NULL CHECK (useful_life_years > 0),
  default_residual_percent NUMERIC(12,4) NOT NULL DEFAULT 5 CHECK (default_residual_percent >= 0),
  depreciation_rate NUMERIC(12,6) NOT NULL DEFAULT 0,
  depreciation_method TEXT NOT NULL DEFAULT 'SLM',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (entity_id, asset_category, asset_sub_category, schedule_iii_name)
);

CREATE INDEX IF NOT EXISTS idx_fixed_asset_schedule_master_entity
ON fixed_asset_schedule_master (entity_id);

CREATE TABLE IF NOT EXISTS fixed_asset_status_history (
  id UUID PRIMARY KEY,
  asset_id UUID NOT NULL REFERENCES fixed_assets(id) ON DELETE CASCADE,
  entity_id UUID NOT NULL REFERENCES tracker_entities(id),
  old_status TEXT,
  new_status TEXT,
  old_condition TEXT,
  new_condition TEXT,
  notes TEXT,
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_fixed_asset_status_history_asset_id
ON fixed_asset_status_history (asset_id);

CREATE INDEX IF NOT EXISTS idx_fixed_asset_status_history_entity_id
ON fixed_asset_status_history (entity_id);

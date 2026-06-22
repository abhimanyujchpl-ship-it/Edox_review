CREATE TABLE IF NOT EXISTS tracker_entities (
  id UUID PRIMARY KEY,
  entity_name TEXT NOT NULL,
  entity_code TEXT,
  financial_year TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE tracker_module_records
  ADD COLUMN IF NOT EXISTS entity_id UUID REFERENCES tracker_entities(id),
  ADD COLUMN IF NOT EXISTS row_data JSONB NOT NULL DEFAULT '{}'::jsonb;

UPDATE tracker_module_records
SET row_data = COALESCE(data, row_data, '{}'::jsonb)
WHERE row_data = '{}'::jsonb OR row_data IS NULL;

ALTER TABLE tracker_rents
  ADD COLUMN IF NOT EXISTS entity_id UUID REFERENCES tracker_entities(id);

ALTER TABLE tracker_upload_batches
  ADD COLUMN IF NOT EXISTS entity_id UUID REFERENCES tracker_entities(id);

CREATE TABLE IF NOT EXISTS fixed_assets (
  id UUID PRIMARY KEY,
  entity_id UUID NOT NULL REFERENCES tracker_entities(id),
  asset_no TEXT,
  asset_code TEXT,
  category TEXT,
  sub_category TEXT,
  schedule_iii_name TEXT,
  description TEXT,
  location TEXT,
  person_in_charge TEXT,
  supplier_name TEXT,
  invoice_number TEXT,
  invoice_date DATE,
  cost NUMERIC(18, 2) NOT NULL DEFAULT 0,
  gst NUMERIC(18, 2) NOT NULL DEFAULT 0,
  total_value NUMERIC(18, 2) NOT NULL DEFAULT 0,
  capitalisation_date DATE,
  useful_life NUMERIC(10, 2),
  residual_value NUMERIC(18, 2),
  depreciation_rate NUMERIC(10, 4),
  accumulated_depreciation NUMERIC(18, 2) NOT NULL DEFAULT 0,
  net_value NUMERIC(18, 2) NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',
  attachments JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE fixed_assets
  ADD COLUMN IF NOT EXISTS attachments JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE fixed_assets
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

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'tracker_module_records_module_key_import_key_key'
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

CREATE INDEX IF NOT EXISTS idx_tracker_rents_entity_id
ON tracker_rents (entity_id);

CREATE INDEX IF NOT EXISTS idx_tracker_upload_batches_entity_id
ON tracker_upload_batches (entity_id);

CREATE INDEX IF NOT EXISTS idx_fixed_assets_entity_id
ON fixed_assets (entity_id);

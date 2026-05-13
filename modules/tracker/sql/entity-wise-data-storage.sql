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

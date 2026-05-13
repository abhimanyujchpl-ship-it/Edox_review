ALTER TABLE fixed_assets
  ADD COLUMN IF NOT EXISTS gst_claimed BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS depreciation_method TEXT NOT NULL DEFAULT 'SLM',
  ADD COLUMN IF NOT EXISTS residual_rate_percent NUMERIC(10,4) NOT NULL DEFAULT 5,
  ADD COLUMN IF NOT EXISTS depreciation_end_date DATE,
  ADD COLUMN IF NOT EXISTS disposal_date DATE,
  ADD COLUMN IF NOT EXISTS sale_value NUMERIC(18,2) NOT NULL DEFAULT 0;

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

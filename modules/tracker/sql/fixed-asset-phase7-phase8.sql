ALTER TABLE fixed_assets
  ADD COLUMN IF NOT EXISTS purchase_date DATE,
  ADD COLUMN IF NOT EXISTS asset_condition TEXT NOT NULL DEFAULT 'Good',
  ADD COLUMN IF NOT EXISTS assigned_to TEXT,
  ADD COLUMN IF NOT EXISTS notes TEXT;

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


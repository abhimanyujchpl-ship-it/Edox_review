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
ON fixed_asset_useful_life_master(entity_id);

CREATE INDEX IF NOT EXISTS idx_fixed_asset_class_master_entity
ON fixed_asset_class_master(entity_id);

CREATE INDEX IF NOT EXISTS idx_fixed_asset_group_master_entity
ON fixed_asset_group_master(entity_id);

CREATE UNIQUE INDEX IF NOT EXISTS ux_fixed_assets_entity_asset_no
ON fixed_assets (entity_id, lower(asset_no));

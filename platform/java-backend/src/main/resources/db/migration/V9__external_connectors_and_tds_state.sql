-- External Connectors and Compliance TDS JSONB state schema.
-- These state tables let Java own server-side data/cache/status APIs while
-- live TRACES and Income Tax browser automation remains outside Java.

CREATE TABLE IF NOT EXISTS external_connector_state (
  id SMALLINT PRIMARY KEY,
  version INTEGER NOT NULL DEFAULT 1,
  saved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);

ALTER TABLE external_connector_state
  ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS saved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS data JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS idx_external_connector_state_saved_at
ON external_connector_state (saved_at);

CREATE TABLE IF NOT EXISTS compliance_tds_state (
  id SMALLINT PRIMARY KEY,
  version INTEGER NOT NULL DEFAULT 1,
  saved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);

ALTER TABLE compliance_tds_state
  ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS saved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS data JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS idx_compliance_tds_state_saved_at
ON compliance_tds_state (saved_at);

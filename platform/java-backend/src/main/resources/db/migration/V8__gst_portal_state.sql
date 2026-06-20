-- GST Portal JSONB state schema.
-- Java keeps the top-level GST Portal separate from Compliance GST and stores
-- migration-era portal state in one reviewed document while the Python browser
-- automation remains an external boundary.

CREATE TABLE IF NOT EXISTS gst_portal_state (
  id SMALLINT PRIMARY KEY,
  version INTEGER NOT NULL DEFAULT 1,
  saved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);

ALTER TABLE gst_portal_state
  ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS saved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS data JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS idx_gst_portal_state_saved_at
ON gst_portal_state (saved_at);

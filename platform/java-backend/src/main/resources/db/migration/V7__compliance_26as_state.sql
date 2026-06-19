-- 26AS JSONB state schema.
-- Java keeps the current platform-native persistence shape for the migration
-- phase: one reviewed state row with arrays for clients, profile config,
-- Books/26AS records, reconciliation, portal sync, and report artifacts.

CREATE TABLE IF NOT EXISTS compliance_26as_state (
  id SMALLINT PRIMARY KEY,
  version INTEGER NOT NULL DEFAULT 1,
  saved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);

ALTER TABLE compliance_26as_state
  ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS saved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS data JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS idx_compliance_26as_state_saved_at
ON compliance_26as_state (saved_at);

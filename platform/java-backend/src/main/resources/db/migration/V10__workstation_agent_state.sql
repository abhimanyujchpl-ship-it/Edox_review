-- Workstation agent and sync API JSONB state schema.
-- Java owns the backend contracts for Collector Agent, Tally sync, and browser
-- automation agent pairing/jobs, while the desktop/browser executables remain external.

CREATE TABLE IF NOT EXISTS workstation_agent_state (
  id SMALLINT PRIMARY KEY,
  version INTEGER NOT NULL DEFAULT 1,
  saved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);

ALTER TABLE workstation_agent_state
  ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS saved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS data JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS idx_workstation_agent_state_saved_at
ON workstation_agent_state (saved_at);

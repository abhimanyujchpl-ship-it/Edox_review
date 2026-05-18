CREATE TABLE IF NOT EXISTS builder_portals (
  id BIGSERIAL PRIMARY KEY,
  license_id BIGINT NOT NULL,
  company_id BIGINT NULL,
  name TEXT NOT NULL,
  code TEXT NOT NULL,
  description TEXT NULL,
  base_url TEXT NOT NULL,
  login_url TEXT NULL,
  login_required BOOLEAN NOT NULL DEFAULT TRUE,
  captcha_required BOOLEAN NOT NULL DEFAULT FALSE,
  otp_required BOOLEAN NOT NULL DEFAULT FALSE,
  default_timeout_ms INTEGER NOT NULL DEFAULT 30000,
  headless_default BOOLEAN NOT NULL DEFAULT TRUE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by BIGINT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (license_id, code)
);

CREATE TABLE IF NOT EXISTS builder_selectors (
  id BIGSERIAL PRIMARY KEY,
  portal_id BIGINT NOT NULL REFERENCES builder_portals(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  key TEXT NOT NULL,
  element_type TEXT NOT NULL,
  selector_type TEXT NOT NULL,
  selector_value TEXT NOT NULL,
  original_html TEXT NULL,
  generated_selector TEXT NULL,
  manual_selector TEXT NULL,
  selected_selector TEXT NOT NULL,
  detected_attributes JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_required BOOLEAN NOT NULL DEFAULT TRUE,
  timeout_ms INTEGER NOT NULL DEFAULT 30000,
  description TEXT NULL,
  created_by BIGINT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (portal_id, key)
);

CREATE TABLE IF NOT EXISTS builder_workflows (
  id BIGSERIAL PRIMARY KEY,
  portal_id BIGINT NOT NULL REFERENCES builder_portals(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  code TEXT NOT NULL,
  description TEXT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by BIGINT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (portal_id, code)
);

CREATE TABLE IF NOT EXISTS builder_workflow_steps (
  id BIGSERIAL PRIMARY KEY,
  workflow_id BIGINT NOT NULL REFERENCES builder_workflows(id) ON DELETE CASCADE,
  step_order INTEGER NOT NULL,
  step_name TEXT NOT NULL,
  action_type TEXT NOT NULL,
  selector_id BIGINT NULL REFERENCES builder_selectors(id) ON DELETE SET NULL,
  url TEXT NULL,
  value_source TEXT NULL,
  fixed_value TEXT NULL,
  runtime_input_key TEXT NULL,
  wait_before_ms INTEGER NOT NULL DEFAULT 0,
  wait_after_ms INTEGER NOT NULL DEFAULT 0,
  timeout_ms INTEGER NOT NULL DEFAULT 30000,
  retry_count INTEGER NOT NULL DEFAULT 0,
  continue_on_failure BOOLEAN NOT NULL DEFAULT FALSE,
  screenshot_on_failure BOOLEAN NOT NULL DEFAULT TRUE,
  validation_rule JSONB NOT NULL DEFAULT '{}'::jsonb,
  step_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  notes TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (workflow_id, step_order)
);

CREATE TABLE IF NOT EXISTS builder_workflow_runs (
  id BIGSERIAL PRIMARY KEY,
  workflow_id BIGINT NOT NULL REFERENCES builder_workflows(id) ON DELETE CASCADE,
  portal_id BIGINT NOT NULL REFERENCES builder_portals(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL,
  company_id BIGINT NULL,
  license_id BIGINT NOT NULL,
  session_id BIGINT NULL,
  status TEXT NOT NULL,
  runtime_inputs JSONB NOT NULL DEFAULT '{}'::jsonb,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ NULL,
  duration_ms INTEGER NULL,
  error_step_id BIGINT NULL,
  error_message TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS builder_execution_logs (
  id BIGSERIAL PRIMARY KEY,
  run_id BIGINT NOT NULL REFERENCES builder_workflow_runs(id) ON DELETE CASCADE,
  step_id BIGINT NULL REFERENCES builder_workflow_steps(id) ON DELETE SET NULL,
  level TEXT NOT NULL,
  message TEXT NOT NULL,
  details JSONB NULL,
  screenshot_path TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS builder_outputs (
  id BIGSERIAL PRIMARY KEY,
  run_id BIGINT NOT NULL REFERENCES builder_workflow_runs(id) ON DELETE CASCADE,
  step_id BIGINT NULL REFERENCES builder_workflow_steps(id) ON DELETE SET NULL,
  output_type TEXT NOT NULL,
  output_key TEXT NOT NULL,
  output_value JSONB NULL,
  file_path TEXT NULL,
  file_name TEXT NULL,
  mime_type TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS builder_sessions (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL,
  portal_id BIGINT NOT NULL REFERENCES builder_portals(id) ON DELETE CASCADE,
  company_id BIGINT NULL,
  license_id BIGINT NOT NULL,
  status TEXT NOT NULL,
  current_url TEXT NULL,
  current_state TEXT NULL,
  browser_context_key TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_activity_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at TIMESTAMPTZ NULL
);

CREATE INDEX IF NOT EXISTS idx_builder_portals_license ON builder_portals (license_id);
CREATE INDEX IF NOT EXISTS idx_builder_selectors_portal ON builder_selectors (portal_id);
CREATE INDEX IF NOT EXISTS idx_builder_workflows_portal ON builder_workflows (portal_id);
CREATE INDEX IF NOT EXISTS idx_builder_workflow_steps_workflow ON builder_workflow_steps (workflow_id, step_order);
CREATE INDEX IF NOT EXISTS idx_builder_workflow_runs_lookup ON builder_workflow_runs (license_id, workflow_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_builder_execution_logs_run ON builder_execution_logs (run_id, created_at);
CREATE INDEX IF NOT EXISTS idx_builder_outputs_run ON builder_outputs (run_id, created_at);
CREATE INDEX IF NOT EXISTS idx_builder_sessions_lookup ON builder_sessions (license_id, status, last_activity_at DESC);


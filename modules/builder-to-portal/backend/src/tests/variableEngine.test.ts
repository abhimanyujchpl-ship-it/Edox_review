import { test } from "node:test";
import assert from "node:assert/strict";

import { resolveStepValue, resolveTemplateVariables } from "../automation/core/variable-engine.js";
import type { WorkflowStepRecord } from "../modules/builder-to-portal/dto/models.js";

const runtimeContext = {
  runtimeInputs: { assessment_year: "2025-26" },
  credentials: { username: "tester", password: "secret" },
  company: { gstin: "29ABCDE1234F1Z5" },
  env: { REGION: "IN" },
  previousOutputs: { login_token: "token-123" },
};

const baseStep: WorkflowStepRecord = {
  id: 1,
  workflow_id: 1,
  step_order: 1,
  step_name: "Fill user",
  action_type: "fill",
  selector_id: null,
  url: null,
  value_source: null,
  fixed_value: null,
  runtime_input_key: null,
  wait_before_ms: 0,
  wait_after_ms: 0,
  timeout_ms: 30000,
  retry_count: 0,
  continue_on_failure: false,
  screenshot_on_failure: true,
  validation_rule: null,
  step_config: {},
  notes: null,
  created_at: "",
  updated_at: "",
};

test("template variables resolve from credentials and runtime inputs", () => {
  const value = resolveTemplateVariables("{{username}}-{{assessment_year}}", runtimeContext);
  assert.equal(value, "tester-2025-26");
});

test("step value resolves runtime_input source", () => {
  const step: WorkflowStepRecord = { ...baseStep, value_source: "runtime_input", runtime_input_key: "assessment_year" };
  const value = resolveStepValue(step, runtimeContext);
  assert.equal(value, "2025-26");
});


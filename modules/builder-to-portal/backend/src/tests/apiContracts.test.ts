import { test } from "node:test";
import assert from "node:assert/strict";

import { runWorkflowSchema, workflowSchema } from "../modules/builder-to-portal/validators/builderSchemas.js";

test("workflow API payload contract validates required fields", () => {
  const parsed = workflowSchema.safeParse({
    portal_id: 1,
    name: "Login Flow",
    code: "login-flow",
    description: "Workflow for login",
    is_active: true,
    steps: [
      {
        step_order: 1,
        step_name: "Open login URL",
        action_type: "open_url",
        selector_id: null,
        url: "https://example.com/login",
        value_source: null,
        fixed_value: null,
        runtime_input_key: null,
        wait_before_ms: 0,
        wait_after_ms: 0,
        timeout_ms: 30000,
        retry_count: 0,
        continue_on_failure: false,
        screenshot_on_failure: true,
        validation_rule: { type: "none" },
        step_config: {},
        notes: null,
      },
    ],
  });
  assert.equal(parsed.success, true);
});

test("run workflow payload accepts manual intervention and compliance consent fields", () => {
  const parsed = runWorkflowSchema.safeParse({
    runtime_inputs: { assessment_year: "2025-26" },
    credentials: {
      username: "USER123",
      password: "secret",
    },
    headless_mode: false,
    debug_mode: true,
    manual_intervention_mode: true,
    compliance_consent: {
      authorized_access_confirmed: true,
      portal_terms_accepted: true,
      manual_challenge_acknowledged: true,
      note: "Authorized compliance run",
    },
  });
  assert.equal(parsed.success, true);
});

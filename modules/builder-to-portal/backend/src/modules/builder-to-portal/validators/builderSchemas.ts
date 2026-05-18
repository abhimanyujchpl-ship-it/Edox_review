import { z } from "zod";

import {
  ELEMENT_TYPES,
  VALIDATION_RULES,
  VALUE_SOURCES,
  WORKFLOW_ACTIONS,
} from "../constants/builderEnums.js";

const selectorTypeSchema = z.enum(["css", "xpath", "text", "role"]);

export const portalSchema = z.object({
  name: z.string().min(2).max(120),
  code: z.string().min(2).max(120),
  description: z.string().max(2000).nullable().optional(),
  base_url: z.string().url(),
  login_url: z.string().url().nullable().optional(),
  login_required: z.boolean(),
  captcha_required: z.boolean(),
  otp_required: z.boolean(),
  default_timeout_ms: z.number().int().min(1000).max(600000),
  headless_default: z.boolean(),
  is_active: z.boolean(),
  company_id: z.number().int().positive().nullable().optional(),
  license_id: z.number().int().positive().optional(),
});

export const selectorGenerateSchema = z.object({
  element_name: z.string().min(1).max(120),
  element_key: z.string().min(1).max(120),
  element_type: z.enum(ELEMENT_TYPES),
  outer_html: z.string().min(3).max(150000),
});

export const selectorSchema = z.object({
  portal_id: z.number().int().positive(),
  name: z.string().min(1).max(120),
  key: z.string().min(1).max(120),
  element_type: z.enum(ELEMENT_TYPES),
  selector_type: selectorTypeSchema,
  generated_selector: z.string().nullable().optional(),
  manual_selector: z.string().nullable().optional(),
  selected_selector: z.string().min(1).max(2000),
  original_html: z.string().nullable().optional(),
  detected_attributes: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
  is_required: z.boolean(),
  timeout_ms: z.number().int().min(1000).max(600000),
  description: z.string().max(2000).nullable().optional(),
});

export const stepSchema = z.object({
  step_order: z.number().int().positive(),
  step_name: z.string().min(1).max(160),
  action_type: z.enum(WORKFLOW_ACTIONS),
  selector_id: z.number().int().positive().nullable(),
  url: z.string().url().nullable(),
  value_source: z.enum(VALUE_SOURCES).nullable(),
  fixed_value: z.string().nullable(),
  runtime_input_key: z.string().max(120).nullable(),
  wait_before_ms: z.number().int().min(0).max(600000),
  wait_after_ms: z.number().int().min(0).max(600000),
  timeout_ms: z.number().int().min(1000).max(600000),
  retry_count: z.number().int().min(0).max(10),
  continue_on_failure: z.boolean(),
  screenshot_on_failure: z.boolean(),
  validation_rule: z
    .object({
      type: z.enum(VALIDATION_RULES),
      expected: z.string().nullable().optional(),
      selectorKey: z.string().nullable().optional(),
    })
    .nullable(),
  step_config: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
  notes: z.string().max(2000).nullable(),
});

export const workflowSchema = z.object({
  portal_id: z.number().int().positive(),
  name: z.string().min(2).max(160),
  code: z.string().min(2).max(120),
  description: z.string().max(2000).nullable(),
  is_active: z.boolean(),
  steps: z.array(stepSchema).min(1),
});

export const runWorkflowSchema = z.object({
  runtime_inputs: z.record(z.string(), z.string()).default({}),
  credentials: z
    .object({
      username: z.string().optional(),
      password: z.string().optional(),
    })
    .optional(),
  headless_mode: z.boolean().optional(),
  debug_mode: z.boolean().optional(),
  manual_intervention_mode: z.boolean().optional(),
  compliance_consent: z
    .object({
      authorized_access_confirmed: z.boolean().optional(),
      portal_terms_accepted: z.boolean().optional(),
      manual_challenge_acknowledged: z.boolean().optional(),
      note: z.string().max(1000).optional(),
    })
    .optional(),
});

export const selectorTestSchema = z.object({
  portal_id: z.number().int().positive(),
  selector: z.string().min(1).max(2000),
  timeout_ms: z.number().int().min(1000).max(120000).optional(),
  url: z.string().url().optional(),
});

import type {
  ElementType,
  ValidationRuleType,
  ValueSource,
  WorkflowAction,
} from "../constants/builderEnums.js";

export type PortalRecord = {
  id: number;
  license_id: number;
  company_id: number | null;
  name: string;
  code: string;
  description: string | null;
  base_url: string;
  login_url: string | null;
  login_required: boolean;
  captcha_required: boolean;
  otp_required: boolean;
  default_timeout_ms: number;
  headless_default: boolean;
  is_active: boolean;
  created_by: number;
  created_at: string;
  updated_at: string;
};

export type SelectorRecord = {
  id: number;
  portal_id: number;
  name: string;
  key: string;
  element_type: ElementType;
  selector_type: "css" | "xpath" | "text" | "role";
  selector_value: string;
  original_html: string | null;
  generated_selector: string | null;
  manual_selector: string | null;
  selected_selector: string;
  detected_attributes: Record<string, unknown>;
  is_required: boolean;
  timeout_ms: number;
  description: string | null;
  created_by: number;
  created_at: string;
  updated_at: string;
};

export type WorkflowRecord = {
  id: number;
  portal_id: number;
  name: string;
  code: string;
  description: string | null;
  version: number;
  is_active: boolean;
  created_by: number;
  created_at: string;
  updated_at: string;
};

export type WorkflowStepRecord = {
  id: number;
  workflow_id: number;
  step_order: number;
  step_name: string;
  action_type: WorkflowAction;
  selector_id: number | null;
  url: string | null;
  value_source: ValueSource | null;
  fixed_value: string | null;
  runtime_input_key: string | null;
  wait_before_ms: number;
  wait_after_ms: number;
  timeout_ms: number;
  retry_count: number;
  continue_on_failure: boolean;
  screenshot_on_failure: boolean;
  validation_rule: { type: ValidationRuleType; expected?: string; selectorKey?: string } | null;
  step_config: Record<string, unknown>;
  notes: string | null;
  created_at: string;
  updated_at: string;
};

export type WorkflowRunRecord = {
  id: number;
  workflow_id: number;
  portal_id: number;
  user_id: number;
  company_id: number | null;
  license_id: number;
  session_id: number | null;
  status: "queued" | "running" | "success" | "failed" | "cancelled";
  runtime_inputs: Record<string, string>;
  started_at: string;
  completed_at: string | null;
  duration_ms: number | null;
  error_step_id: number | null;
  error_message: string | null;
  created_at: string;
};

export type ExecutionLogRecord = {
  id: number;
  run_id: number;
  step_id: number | null;
  level: "debug" | "info" | "warn" | "error";
  message: string;
  details: Record<string, unknown> | null;
  screenshot_path: string | null;
  created_at: string;
};

export type OutputRecord = {
  id: number;
  run_id: number;
  step_id: number | null;
  output_type: string;
  output_key: string;
  output_value: Record<string, unknown> | null;
  file_path: string | null;
  file_name: string | null;
  mime_type: string | null;
  created_at: string;
};

export type SessionRecord = {
  id: number;
  user_id: number;
  portal_id: number;
  company_id: number | null;
  license_id: number;
  status: "open" | "closed" | "error";
  current_url: string | null;
  current_state: string | null;
  browser_context_key: string;
  created_at: string;
  last_activity_at: string;
  closed_at: string | null;
};


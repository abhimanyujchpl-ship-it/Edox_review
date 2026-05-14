export type BuilderId = number;

export type ElementType =
  | "input"
  | "button"
  | "link"
  | "dropdown"
  | "table"
  | "menu"
  | "checkbox"
  | "radio"
  | "captcha"
  | "file"
  | "container";

export type SelectorType = "css" | "xpath" | "text" | "role";

export type WorkflowActionType =
  | "open_url"
  | "click"
  | "fill"
  | "select"
  | "check"
  | "uncheck"
  | "wait_for_selector"
  | "wait_for_text"
  | "wait_for_url"
  | "wait_fixed"
  | "pause_manual"
  | "extract_text"
  | "extract_table"
  | "download_file"
  | "screenshot"
  | "switch_frame"
  | "switch_page"
  | "close_popup"
  | "condition"
  | "end";

export type ValueSourceType =
  | "fixed_value"
  | "runtime_input"
  | "credential.username"
  | "credential.password"
  | "company.pan"
  | "company.tan"
  | "company.gstin"
  | "previous_step_output"
  | "environment_variable";

export type ValidationRuleType =
  | "selector_visible"
  | "selector_hidden"
  | "text_visible"
  | "url_contains"
  | "table_has_rows"
  | "download_started"
  | "manual_confirmed"
  | "none";

export type RunStatus = "queued" | "running" | "success" | "failed" | "cancelled";

export type LogLevel = "debug" | "info" | "warn" | "error";

export type DetectedAttributes = {
  tag: string | null;
  id: string | null;
  name: string | null;
  className: string | null;
  text: string | null;
  placeholder: string | null;
  ariaLabel: string | null;
  role: string | null;
  inputType: string | null;
  dataTestId: string | null;
};

export type BuilderPortal = {
  id: BuilderId;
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

export type BuilderSelector = {
  id: BuilderId;
  portal_id: BuilderId;
  name: string;
  key: string;
  element_type: ElementType;
  selector_type: SelectorType;
  selector_value: string;
  original_html: string | null;
  generated_selector: string | null;
  manual_selector: string | null;
  selected_selector: string;
  detected_attributes: DetectedAttributes;
  is_required: boolean;
  timeout_ms: number;
  description: string | null;
  created_by: number;
  created_at: string;
  updated_at: string;
};

export type StepValidationRule = {
  type: ValidationRuleType;
  expected?: string;
  selectorKey?: string;
};

export type BuilderWorkflow = {
  id: BuilderId;
  portal_id: BuilderId;
  name: string;
  code: string;
  description: string | null;
  version: number;
  is_active: boolean;
  created_by: number;
  created_at: string;
  updated_at: string;
};

export type BuilderWorkflowStep = {
  id: BuilderId;
  workflow_id: BuilderId;
  step_order: number;
  step_name: string;
  action_type: WorkflowActionType;
  selector_id: BuilderId | null;
  url: string | null;
  value_source: ValueSourceType | null;
  fixed_value: string | null;
  runtime_input_key: string | null;
  wait_before_ms: number;
  wait_after_ms: number;
  timeout_ms: number;
  retry_count: number;
  continue_on_failure: boolean;
  screenshot_on_failure: boolean;
  validation_rule: StepValidationRule | null;
  step_config: Record<string, string | number | boolean | null>;
  notes: string | null;
  created_at: string;
  updated_at: string;
};

export type BuilderWorkflowRun = {
  id: BuilderId;
  workflow_id: BuilderId;
  portal_id: BuilderId;
  user_id: number;
  company_id: number | null;
  license_id: number;
  session_id: BuilderId | null;
  status: RunStatus;
  runtime_inputs: Record<string, string>;
  started_at: string;
  completed_at: string | null;
  duration_ms: number | null;
  error_step_id: BuilderId | null;
  error_message: string | null;
  created_at: string;
};

export type BuilderExecutionLog = {
  id: BuilderId;
  run_id: BuilderId;
  step_id: BuilderId | null;
  level: LogLevel;
  message: string;
  details: Record<string, string | number | boolean | null> | null;
  screenshot_path: string | null;
  created_at: string;
};

export type BuilderOutput = {
  id: BuilderId;
  run_id: BuilderId;
  step_id: BuilderId | null;
  output_type: "text" | "table" | "file" | "json";
  output_key: string;
  output_value: Record<string, unknown> | null;
  file_path: string | null;
  file_name: string | null;
  mime_type: string | null;
  created_at: string;
};

export type BuilderSession = {
  id: BuilderId;
  user_id: number;
  portal_id: BuilderId;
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

export type BuilderDownloadItem = {
  id: BuilderId;
  run_id: BuilderId;
  output_type: string;
  output_key: string;
  file_name: string | null;
  mime_type: string | null;
  created_at: string;
};

export type CreatePortalPayload = Omit<
  BuilderPortal,
  "id" | "created_at" | "updated_at" | "created_by" | "license_id"
> & { license_id?: number };

export type CreateSelectorPayload = Omit<
  BuilderSelector,
  "id" | "created_at" | "updated_at" | "created_by" | "selector_value"
> & { selector_value?: string };

export type CreateWorkflowPayload = Omit<
  BuilderWorkflow,
  "id" | "version" | "created_at" | "updated_at" | "created_by"
> & { steps: Omit<BuilderWorkflowStep, "id" | "workflow_id" | "created_at" | "updated_at">[] };

export type RunWorkflowPayload = {
  runtime_inputs: Record<string, string>;
  credentials?: { username?: string; password?: string };
  headless_mode?: boolean;
  debug_mode?: boolean;
  manual_intervention_mode?: boolean;
  compliance_consent?: {
    authorized_access_confirmed?: boolean;
    portal_terms_accepted?: boolean;
    manual_challenge_acknowledged?: boolean;
    note?: string;
  };
};

export type SelectorGenerateRequest = {
  element_name: string;
  element_key: string;
  element_type: ElementType;
  outer_html: string;
};

export type SelectorGenerateResponse = {
  generated_selector: string;
  selector_type: SelectorType;
  detected_attributes: DetectedAttributes;
  selector_candidates: { selector: string; selector_type: SelectorType; reason: string }[];
};

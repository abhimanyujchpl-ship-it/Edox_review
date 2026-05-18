export const WORKFLOW_ACTIONS = [
  "open_url",
  "click",
  "fill",
  "select",
  "check",
  "uncheck",
  "wait_for_selector",
  "wait_for_text",
  "wait_for_url",
  "wait_fixed",
  "pause_manual",
  "extract_text",
  "extract_table",
  "download_file",
  "screenshot",
  "switch_frame",
  "switch_page",
  "close_popup",
  "condition",
  "end",
] as const;

export const VALUE_SOURCES = [
  "fixed_value",
  "runtime_input",
  "credential.username",
  "credential.password",
  "company.pan",
  "company.tan",
  "company.gstin",
  "previous_step_output",
  "environment_variable",
] as const;

export const VALIDATION_RULES = [
  "selector_visible",
  "selector_hidden",
  "text_visible",
  "url_contains",
  "table_has_rows",
  "download_started",
  "manual_confirmed",
  "none",
] as const;

export const ELEMENT_TYPES = [
  "input",
  "button",
  "link",
  "dropdown",
  "table",
  "menu",
  "checkbox",
  "radio",
  "captcha",
  "file",
  "container",
] as const;

export type WorkflowAction = (typeof WORKFLOW_ACTIONS)[number];
export type ValueSource = (typeof VALUE_SOURCES)[number];
export type ValidationRuleType = (typeof VALIDATION_RULES)[number];
export type ElementType = (typeof ELEMENT_TYPES)[number];


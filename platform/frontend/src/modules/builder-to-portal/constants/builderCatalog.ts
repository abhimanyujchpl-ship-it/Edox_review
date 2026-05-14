import type { ElementType, ValidationRuleType, ValueSourceType, WorkflowActionType } from "../types/builderTypes";

type CatalogItem<T extends string> = {
  value: T;
  label: string;
  description: string;
};

type ActionItem = CatalogItem<WorkflowActionType> & {
  requiresSelector?: boolean;
  acceptsValue?: boolean;
};

export const ELEMENT_TYPE_OPTIONS: CatalogItem<ElementType>[] = [
  { value: "input", label: "Input", description: "Text entry and numeric fields" },
  { value: "button", label: "Button", description: "Clickable command button" },
  { value: "link", label: "Link", description: "Navigation hyperlink" },
  { value: "dropdown", label: "Dropdown", description: "Select menu element" },
  { value: "table", label: "Table", description: "Tabular data container" },
  { value: "menu", label: "Menu", description: "Menu or navigation group" },
  { value: "checkbox", label: "Checkbox", description: "Boolean selection control" },
  { value: "radio", label: "Radio", description: "Single-choice selector" },
  { value: "captcha", label: "Captcha", description: "Captcha placeholder control" },
  { value: "file", label: "File", description: "File input / uploader element" },
  { value: "container", label: "Container", description: "Generic wrapper container" },
];

export const ACTION_OPTIONS: ActionItem[] = [
  { value: "open_url", label: "Open URL", description: "Navigate browser to URL" },
  { value: "click", label: "Click", description: "Click element", requiresSelector: true },
  { value: "fill", label: "Fill", description: "Fill value into input", requiresSelector: true, acceptsValue: true },
  { value: "select", label: "Select", description: "Select dropdown option", requiresSelector: true, acceptsValue: true },
  { value: "check", label: "Check", description: "Check checkbox or radio", requiresSelector: true },
  { value: "uncheck", label: "Uncheck", description: "Uncheck checkbox", requiresSelector: true },
  { value: "wait_for_selector", label: "Wait For Selector", description: "Wait until selector appears", requiresSelector: true },
  { value: "wait_for_text", label: "Wait For Text", description: "Wait until text is visible", acceptsValue: true },
  { value: "wait_for_url", label: "Wait For URL", description: "Wait until URL condition matches", acceptsValue: true },
  { value: "wait_fixed", label: "Wait Fixed", description: "Wait fixed milliseconds", acceptsValue: true },
  { value: "pause_manual", label: "Pause Manual", description: "Pause execution for manual confirmation" },
  { value: "extract_text", label: "Extract Text", description: "Extract text from element", requiresSelector: true },
  { value: "extract_table", label: "Extract Table", description: "Extract rows from table", requiresSelector: true },
  { value: "download_file", label: "Download File", description: "Trigger and track file download", requiresSelector: true },
  { value: "screenshot", label: "Screenshot", description: "Capture screenshot of page or selector" },
  { value: "switch_frame", label: "Switch Frame", description: "Switch to target iframe", requiresSelector: true },
  { value: "switch_page", label: "Switch Page", description: "Switch active browser tab/popup" },
  { value: "close_popup", label: "Close Popup", description: "Close active popup page" },
  { value: "condition", label: "Condition", description: "Conditional branching using context values", acceptsValue: true },
  { value: "end", label: "End", description: "End workflow execution" },
];

export const VALUE_SOURCE_OPTIONS: CatalogItem<ValueSourceType>[] = [
  { value: "fixed_value", label: "Fixed Value", description: "Use a static configured value" },
  { value: "runtime_input", label: "Runtime Input", description: "Resolve from runtime input map" },
  { value: "credential.username", label: "Credential Username", description: "Use runtime username credential" },
  { value: "credential.password", label: "Credential Password", description: "Use runtime password credential" },
  { value: "company.pan", label: "Company PAN", description: "Use company PAN context" },
  { value: "company.tan", label: "Company TAN", description: "Use company TAN context" },
  { value: "company.gstin", label: "Company GSTIN", description: "Use company GSTIN context" },
  { value: "previous_step_output", label: "Previous Step Output", description: "Resolve from captured prior output" },
  { value: "environment_variable", label: "Environment Variable", description: "Resolve from environment variables" },
];

export const VALIDATION_RULE_OPTIONS: CatalogItem<ValidationRuleType>[] = [
  { value: "selector_visible", label: "Selector Visible", description: "Selected element should be visible" },
  { value: "selector_hidden", label: "Selector Hidden", description: "Selected element should be hidden" },
  { value: "text_visible", label: "Text Visible", description: "Configured text should be visible on page" },
  { value: "url_contains", label: "URL Contains", description: "Current URL must contain expected text" },
  { value: "table_has_rows", label: "Table Has Rows", description: "Extracted table should include rows" },
  { value: "download_started", label: "Download Started", description: "Download should be triggered" },
  { value: "manual_confirmed", label: "Manual Confirmed", description: "Manual checkpoint must be confirmed" },
  { value: "none", label: "None", description: "No validation for this step" },
];

export const RUN_STATUS_META: Record<string, { tone: "slate" | "blue" | "emerald" | "red" | "amber"; label: string }> = {
  queued: { tone: "slate", label: "Queued" },
  running: { tone: "blue", label: "Running" },
  success: { tone: "emerald", label: "Success" },
  failed: { tone: "red", label: "Failed" },
  cancelled: { tone: "amber", label: "Cancelled" },
};


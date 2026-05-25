import type { TracesSessionEvent } from "./browserSessionManager";
import { extractSelectorTrace, type SelectorTrace } from "./selectorHighlighter";

export type WorkflowLogLevel = "info" | "success" | "warning" | "error";

export type WorkflowLogEntry = {
  id: string;
  at: string;
  state: string;
  message: string;
  level: WorkflowLogLevel;
  url: string;
  selectorTrace: SelectorTrace | null;
};

function normalizeLevelFromState(state: string): WorkflowLogLevel {
  const normalized = String(state || "").trim().toLowerCase();
  if (
    normalized.includes("failed")
    || normalized.includes("error")
    || normalized.includes("permission_denied")
    || normalized.includes("invalid_credentials")
  ) {
    return "error";
  }
  if (normalized.includes("authenticated") || normalized.includes("ready")) {
    return "success";
  }
  if (normalized.includes("captcha") || normalized.includes("waiting")) {
    return "warning";
  }
  return "info";
}

export function buildSessionWorkflowLogs(events: TracesSessionEvent[]): WorkflowLogEntry[] {
  return (events || []).map((event, index) => {
    const at = String(event.at || "");
    const state = String(event.state || "");
    const message = String(event.message || "");
    return {
      id: `${at || "evt"}-${state || "state"}-${index}`,
      at,
      state,
      message,
      level: normalizeLevelFromState(state),
      url: String(event.url || ""),
      selectorTrace: extractSelectorTrace(message),
    };
  });
}

export function createManualWorkflowLog(payload: {
  state: string;
  message: string;
  level?: WorkflowLogLevel;
}): WorkflowLogEntry {
  const at = new Date().toISOString();
  const state = String(payload.state || "").trim() || "ui_event";
  const message = String(payload.message || "").trim();
  return {
    id: `${at}-${state}-${Math.random().toString(16).slice(2, 8)}`,
    at,
    state,
    message,
    level: payload.level || normalizeLevelFromState(state),
    url: "",
    selectorTrace: extractSelectorTrace(message),
  };
}

export function mergeWorkflowLogs(sessionLogs: WorkflowLogEntry[], uiLogs: WorkflowLogEntry[]): WorkflowLogEntry[] {
  return [...sessionLogs, ...uiLogs]
    .sort((left, right) => String(left.at || "").localeCompare(String(right.at || "")));
}

export function formatWorkflowLogTime(iso: string): string {
  const stamp = String(iso || "").trim();
  if (!stamp) return "--:--:--";
  const date = new Date(stamp);
  if (Number.isNaN(date.getTime())) return "--:--:--";
  return date.toLocaleTimeString("en-IN", { hour12: false });
}

export type SelectorTracePhase = "checking" | "matched" | "failed";

export type SelectorTrace = {
  field: string;
  selector: string;
  phase: SelectorTracePhase;
};

const CHECKING_PATTERN = /^Checking selector \[(.+?)\]:\s*(.+)$/i;
const MATCHED_PATTERN = /^Selector matched \[(.+?)\]:\s*(.+?)(?:\s*\(|$)/i;
const FAILED_PATTERN = /^Selector failed \[(.+?)\]:\s*(.+)$/i;

export function extractSelectorTrace(message: string): SelectorTrace | null {
  const text = String(message || "").trim();
  if (!text) return null;

  const checking = CHECKING_PATTERN.exec(text);
  if (checking) {
    return {
      field: String(checking[1] || "").trim() || "field",
      selector: String(checking[2] || "").trim(),
      phase: "checking",
    };
  }

  const matched = MATCHED_PATTERN.exec(text);
  if (matched) {
    return {
      field: String(matched[1] || "").trim() || "field",
      selector: String(matched[2] || "").trim(),
      phase: "matched",
    };
  }

  const failed = FAILED_PATTERN.exec(text);
  if (failed) {
    return {
      field: String(failed[1] || "").trim() || "field",
      selector: String(failed[2] || "").trim(),
      phase: "failed",
    };
  }

  return null;
}

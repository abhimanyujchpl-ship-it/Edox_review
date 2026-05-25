import { gstAdapter } from "./gst.js";
import { incomeTaxAdapter } from "./incomeTax.js";
import { tracesAdapter } from "./traces.js";

const adapters = new Map([
  [gstAdapter.key, gstAdapter],
  [tracesAdapter.key, tracesAdapter],
  [incomeTaxAdapter.key, incomeTaxAdapter],
]);

export function getAdapter(moduleKey) {
  return adapters.get(String(moduleKey || "").trim());
}

export function listCapabilities() {
  return Array.from(adapters.values()).map((adapter) => ({
    key: adapter.key,
    actions: adapter.actions,
    workflow_version: adapter.workflowVersion,
  }));
}

export function listModuleKeys() {
  return Array.from(adapters.keys());
}

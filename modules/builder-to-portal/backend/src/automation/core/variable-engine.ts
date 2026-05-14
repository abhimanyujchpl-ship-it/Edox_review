import type { WorkflowStepRecord } from "../../modules/builder-to-portal/dto/models.js";
import type { RuntimeContext } from "../shared/types.js";

function toStringValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}

function readPathObject(input: Record<string, unknown>, path: string): unknown {
  return path.split(".").reduce<unknown>((acc, part) => {
    if (!acc || typeof acc !== "object") return undefined;
    return (acc as Record<string, unknown>)[part];
  }, input);
}

function resolveToken(token: string, runtime: RuntimeContext): string {
  const trimmed = token.trim();
  if (trimmed === "username") return runtime.credentials.username || "";
  if (trimmed === "password") return runtime.credentials.password || "";

  const runtimeValue = runtime.runtimeInputs[trimmed];
  if (runtimeValue !== undefined) return runtimeValue;

  if (trimmed.startsWith("company.")) {
    return toStringValue(readPathObject(runtime.company as Record<string, unknown>, trimmed.replace("company.", "")));
  }
  if (trimmed.startsWith("previousStep.")) {
    return toStringValue(readPathObject(runtime.previousOutputs, trimmed.replace("previousStep.", "")));
  }
  if (trimmed.startsWith("env.")) {
    return runtime.env[trimmed.replace("env.", "")] || "";
  }
  return "";
}

export function resolveTemplateVariables(template: string, runtime: RuntimeContext): string {
  return template.replace(/\{\{\s*([^}]+)\s*\}\}/g, (_match, token) => resolveToken(token, runtime));
}

export function resolveStepValue(step: WorkflowStepRecord, runtime: RuntimeContext): string | null {
  if (step.value_source === "runtime_input") {
    if (!step.runtime_input_key) return null;
    return runtime.runtimeInputs[step.runtime_input_key] ?? null;
  }
  if (step.value_source === "credential.username") {
    return runtime.credentials.username || null;
  }
  if (step.value_source === "credential.password") {
    return runtime.credentials.password || null;
  }
  if (step.value_source === "company.pan") {
    return runtime.company.pan || null;
  }
  if (step.value_source === "company.tan") {
    return runtime.company.tan || null;
  }
  if (step.value_source === "company.gstin") {
    return runtime.company.gstin || null;
  }
  if (step.value_source === "previous_step_output") {
    if (!step.runtime_input_key) return null;
    const output = runtime.previousOutputs[step.runtime_input_key];
    return output ? toStringValue(output) : null;
  }
  if (step.value_source === "environment_variable") {
    if (!step.runtime_input_key) return null;
    return runtime.env[step.runtime_input_key] || null;
  }

  if (step.fixed_value) {
    return resolveTemplateVariables(step.fixed_value, runtime);
  }

  return null;
}


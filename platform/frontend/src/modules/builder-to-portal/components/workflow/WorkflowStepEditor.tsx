import { useMemo, useState } from "react";
import { GripVertical, Plus, Trash2, ChevronDown, ChevronRight, Copy } from "lucide-react";

import {
  ACTION_OPTIONS,
  VALIDATION_RULE_OPTIONS,
  VALUE_SOURCE_OPTIONS,
} from "../../constants/builderCatalog";
import type {
  BuilderSelector,
  StepValidationRule,
  ValueSourceType,
  WorkflowActionType,
} from "../../types/builderTypes";

export type WorkflowStepDraft = {
  step_order: number;
  step_name: string;
  action_type: WorkflowActionType;
  selector_id: number | null;
  url: string;
  value_source: ValueSourceType | "";
  fixed_value: string;
  runtime_input_key: string;
  wait_before_ms: number;
  wait_after_ms: number;
  timeout_ms: number;
  retry_count: number;
  continue_on_failure: boolean;
  screenshot_on_failure: boolean;
  validation_rule: StepValidationRule | null;
  notes: string;
  step_config: Record<string, string | number | boolean | null>;
};

type WorkflowStepEditorProps = {
  selectors: BuilderSelector[];
  steps: WorkflowStepDraft[];
  onChange: (steps: WorkflowStepDraft[]) => void;
};

export function createDefaultStep(order: number): WorkflowStepDraft {
  return {
    step_order: order,
    step_name: `Step ${order}`,
    action_type: "open_url",
    selector_id: null,
    url: "",
    value_source: "",
    fixed_value: "",
    runtime_input_key: "",
    wait_before_ms: 0,
    wait_after_ms: 0,
    timeout_ms: 30000,
    retry_count: 0,
    continue_on_failure: false,
    screenshot_on_failure: true,
    validation_rule: { type: "none" },
    notes: "",
    step_config: {},
  };
}

function renumber(steps: WorkflowStepDraft[]): WorkflowStepDraft[] {
  return steps.map((step, idx) => ({ ...step, step_order: idx + 1 }));
}

export default function WorkflowStepEditor({ selectors, steps, onChange }: WorkflowStepEditorProps) {
  const [collapsed, setCollapsed] = useState<Record<number, boolean>>({});
  const [dragIndex, setDragIndex] = useState<number | null>(null);

  const selectorOptions = useMemo(
    () => selectors.map((selector) => ({ id: selector.id, label: `${selector.key} - ${selector.name}` })),
    [selectors]
  );
  const labelClass = "block text-[11px] font-semibold uppercase tracking-wide text-slate-500";
  const inputClass =
    "h-10 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-700 transition focus:border-sky-400 focus:bg-white focus:outline-none focus:ring-4 focus:ring-sky-100";

  function updateStep(index: number, next: Partial<WorkflowStepDraft>) {
    onChange(
      steps.map((step, idx) => {
        if (idx !== index) return step;
        return { ...step, ...next };
      })
    );
  }

  function addStep() {
    onChange([...steps, createDefaultStep(steps.length + 1)]);
  }

  function removeStep(index: number) {
    const updated = steps.filter((_, idx) => idx !== index);
    onChange(renumber(updated));
  }

  function duplicateStep(index: number) {
    const source = steps[index];
    const inserted = [...steps];
    inserted.splice(index + 1, 0, {
      ...source,
      step_name: `${source.step_name} Copy`,
    });
    onChange(renumber(inserted));
  }

  function reorder(from: number, to: number) {
    if (from === to || from < 0 || to < 0 || from >= steps.length || to >= steps.length) return;
    const updated = [...steps];
    const [moved] = updated.splice(from, 1);
    updated.splice(to, 0, moved);
    onChange(renumber(updated));
  }

  return (
    <div className="space-y-3">
      {steps.map((step, index) => {
        const actionMeta = ACTION_OPTIONS.find((action) => action.value === step.action_type);
        const isCollapsed = collapsed[index] === true;
        return (
          <div
            key={`step-${index}`}
            draggable
            onDragStart={() => setDragIndex(index)}
            onDragOver={(event) => event.preventDefault()}
            onDrop={() => {
              if (dragIndex === null) return;
              reorder(dragIndex, index);
              setDragIndex(null);
            }}
            className="rounded-2xl border border-slate-200 bg-white shadow-[0_14px_28px_-28px_rgba(15,23,42,0.8)]"
          >
            <div className="flex items-center gap-2 border-b border-slate-100 px-4 py-3">
              <GripVertical className="h-4 w-4 cursor-grab text-slate-400" />
              <button
                type="button"
                className="text-slate-500"
                onClick={() => setCollapsed((prev) => ({ ...prev, [index]: !prev[index] }))}
              >
                {isCollapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
              </button>
              <span className="text-sm font-semibold text-slate-800">
                {step.step_order}. {step.step_name}
              </span>
              <span className="ml-auto text-xs text-slate-500">{actionMeta?.label || step.action_type}</span>
              <button
                type="button"
                className="h-8 w-8 rounded-lg border border-slate-200 text-slate-500 transition hover:bg-slate-50"
                onClick={() => duplicateStep(index)}
                title="Duplicate step"
              >
                <Copy className="mx-auto h-4 w-4" />
              </button>
              <button
                type="button"
                className="h-8 w-8 rounded-lg border border-slate-200 text-slate-500 transition hover:border-red-200 hover:bg-red-50 hover:text-red-600"
                onClick={() => removeStep(index)}
                title="Delete step"
              >
                <Trash2 className="mx-auto h-4 w-4" />
              </button>
            </div>

            {!isCollapsed ? (
              <div className="space-y-3 p-4">
                <div className="grid gap-3 md:grid-cols-3">
                  <label className="space-y-1.5">
                    <span className={labelClass}>Step Name</span>
                    <input
                      value={step.step_name}
                      onChange={(event) => updateStep(index, { step_name: event.target.value })}
                      className={inputClass}
                    />
                  </label>
                  <label className="space-y-1.5">
                    <span className={labelClass}>Action Type</span>
                    <select
                      value={step.action_type}
                      onChange={(event) =>
                        updateStep(index, {
                          action_type: event.target.value as WorkflowActionType,
                        })
                      }
                      className={inputClass}
                    >
                      {ACTION_OPTIONS.map((action) => (
                        <option key={action.value} value={action.value}>
                          {action.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1.5">
                    <span className={labelClass}>Selector</span>
                    <select
                      value={step.selector_id ?? ""}
                      onChange={(event) =>
                        updateStep(index, {
                          selector_id: event.target.value ? Number(event.target.value) : null,
                        })
                      }
                      className={inputClass}
                    >
                      <option value="">None</option>
                      {selectorOptions.map((selector) => (
                        <option key={selector.id} value={selector.id}>
                          {selector.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <div className="grid gap-3 md:grid-cols-3">
                  <label className="space-y-1.5">
                    <span className={labelClass}>URL</span>
                    <input
                      value={step.url}
                      onChange={(event) => updateStep(index, { url: event.target.value })}
                      className={inputClass}
                      placeholder="https://example.com/path"
                    />
                  </label>
                  <label className="space-y-1.5">
                    <span className={labelClass}>Value Source</span>
                    <select
                      value={step.value_source}
                      onChange={(event) =>
                        updateStep(index, { value_source: event.target.value as ValueSourceType | "" })
                      }
                      className={inputClass}
                    >
                      <option value="">None</option>
                      {VALUE_SOURCE_OPTIONS.map((source) => (
                        <option key={source.value} value={source.value}>
                          {source.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1.5">
                    <span className={labelClass}>Validation</span>
                    <select
                      value={step.validation_rule?.type || "none"}
                      onChange={(event) =>
                        updateStep(index, {
                          validation_rule: {
                            ...(step.validation_rule || {}),
                            type: event.target.value as StepValidationRule["type"],
                          },
                        })
                      }
                      className={inputClass}
                    >
                      {VALIDATION_RULE_OPTIONS.map((rule) => (
                        <option key={rule.value} value={rule.value}>
                          {rule.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <div className="grid gap-3 md:grid-cols-3">
                  <label className="space-y-1.5">
                    <span className={labelClass}>Fixed Value</span>
                    <input
                      value={step.fixed_value}
                      onChange={(event) => updateStep(index, { fixed_value: event.target.value })}
                      className={inputClass}
                      placeholder="{{username}}"
                    />
                  </label>
                  <label className="space-y-1.5">
                    <span className={labelClass}>Runtime Input Key</span>
                    <input
                      value={step.runtime_input_key}
                      onChange={(event) => updateStep(index, { runtime_input_key: event.target.value })}
                      className={inputClass}
                      placeholder="assessment_year"
                    />
                  </label>
                  <label className="space-y-1.5">
                    <span className={labelClass}>Validation Expected</span>
                    <input
                      value={step.validation_rule?.expected || ""}
                      onChange={(event) =>
                        updateStep(index, {
                          validation_rule: {
                            ...(step.validation_rule || { type: "none" }),
                            expected: event.target.value,
                          },
                        })
                      }
                      className={inputClass}
                      placeholder="Expected text or URL fragment"
                    />
                  </label>
                </div>

                <div className="grid gap-3 md:grid-cols-4">
                  <label className="space-y-1.5">
                    <span className={labelClass}>Wait Before (ms)</span>
                    <input
                      type="number"
                      min={0}
                      value={step.wait_before_ms}
                      onChange={(event) => updateStep(index, { wait_before_ms: Number(event.target.value) })}
                      className={inputClass}
                    />
                  </label>
                  <label className="space-y-1.5">
                    <span className={labelClass}>Wait After (ms)</span>
                    <input
                      type="number"
                      min={0}
                      value={step.wait_after_ms}
                      onChange={(event) => updateStep(index, { wait_after_ms: Number(event.target.value) })}
                      className={inputClass}
                    />
                  </label>
                  <label className="space-y-1.5">
                    <span className={labelClass}>Timeout (ms)</span>
                    <input
                      type="number"
                      min={1000}
                      value={step.timeout_ms}
                      onChange={(event) => updateStep(index, { timeout_ms: Number(event.target.value) })}
                      className={inputClass}
                    />
                  </label>
                  <label className="space-y-1.5">
                    <span className={labelClass}>Retry Count</span>
                    <input
                      type="number"
                      min={0}
                      value={step.retry_count}
                      onChange={(event) => updateStep(index, { retry_count: Number(event.target.value) })}
                      className={inputClass}
                    />
                  </label>
                </div>

                <div className="grid gap-2 sm:grid-cols-2">
                  <label className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-700">
                    <input
                      type="checkbox"
                      checked={step.continue_on_failure}
                      onChange={(event) => updateStep(index, { continue_on_failure: event.target.checked })}
                    />
                    Continue On Failure
                  </label>
                  <label className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-700">
                    <input
                      type="checkbox"
                      checked={step.screenshot_on_failure}
                      onChange={(event) => updateStep(index, { screenshot_on_failure: event.target.checked })}
                    />
                    Screenshot On Failure
                  </label>
                </div>

                <label className="block space-y-1.5">
                  <span className={labelClass}>Notes</span>
                  <textarea
                    value={step.notes}
                    onChange={(event) => updateStep(index, { notes: event.target.value })}
                    className="min-h-[90px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-700 transition focus:border-sky-400 focus:bg-white focus:outline-none focus:ring-4 focus:ring-sky-100"
                  />
                </label>
              </div>
            ) : null}
          </div>
        );
      })}

      <button
        type="button"
        onClick={addStep}
        className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-600 transition hover:bg-slate-50"
      >
        <Plus className="h-4 w-4" />
        Add Step
      </button>
    </div>
  );
}

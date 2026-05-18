import { useEffect, useMemo, useState } from "react";
import { Copy, Download, Plus, Save, Trash2, Upload } from "lucide-react";

import { useToast } from "../../../contexts/ToastContext";
import { builderToPortalApi } from "../api/builderToPortalApi";
import BuilderPageHero from "../components/common/BuilderPageHero";
import PanelCard from "../components/common/PanelCard";
import JsonImportDialog from "../components/dialogs/JsonImportDialog";
import WorkflowStepEditor, {
  createDefaultStep,
  type WorkflowStepDraft,
} from "../components/workflow/WorkflowStepEditor";
import WorkflowLibraryPanel from "../components/workflow/WorkflowLibraryPanel";
import { validateWorkflowDraft } from "../schemas/workflowSchema";
import {
  clearWorkflowDraft,
  readWorkflowDraft,
  saveWorkflowDraft,
} from "../store/builderDraftStorage";
import type {
  BuilderPortal,
  BuilderSelector,
  BuilderWorkflow,
  BuilderWorkflowStep,
  CreateWorkflowPayload,
} from "../types/builderTypes";

function toDraftStep(step: BuilderWorkflowStep): WorkflowStepDraft {
  return {
    step_order: step.step_order,
    step_name: step.step_name,
    action_type: step.action_type,
    selector_id: step.selector_id,
    url: step.url || "",
    value_source: step.value_source || "",
    fixed_value: step.fixed_value || "",
    runtime_input_key: step.runtime_input_key || "",
    wait_before_ms: step.wait_before_ms,
    wait_after_ms: step.wait_after_ms,
    timeout_ms: step.timeout_ms,
    retry_count: step.retry_count,
    continue_on_failure: step.continue_on_failure,
    screenshot_on_failure: step.screenshot_on_failure,
    validation_rule: step.validation_rule,
    notes: step.notes || "",
    step_config: step.step_config || {},
  };
}

function toApiStep(step: WorkflowStepDraft, index: number) {
  return {
    workflow_id: 0,
    step_order: index + 1,
    step_name: step.step_name,
    action_type: step.action_type,
    selector_id: step.selector_id,
    url: step.url || null,
    value_source: step.value_source || null,
    fixed_value: step.fixed_value || null,
    runtime_input_key: step.runtime_input_key || null,
    wait_before_ms: step.wait_before_ms,
    wait_after_ms: step.wait_after_ms,
    timeout_ms: step.timeout_ms,
    retry_count: step.retry_count,
    continue_on_failure: step.continue_on_failure,
    screenshot_on_failure: step.screenshot_on_failure,
    validation_rule: step.validation_rule,
    step_config: step.step_config || {},
    notes: step.notes || null,
  };
}

export default function WorkflowBuilderPage() {
  const { success, error: showError } = useToast();
  const [portals, setPortals] = useState<BuilderPortal[]>([]);
  const [selectors, setSelectors] = useState<BuilderSelector[]>([]);
  const [workflows, setWorkflows] = useState<BuilderWorkflow[]>([]);
  const [selectedPortalId, setSelectedPortalId] = useState<number | null>(null);
  const [selectedWorkflowId, setSelectedWorkflowId] = useState<number | null>(null);
  const [workflowName, setWorkflowName] = useState("");
  const [workflowCode, setWorkflowCode] = useState("");
  const [workflowDescription, setWorkflowDescription] = useState("");
  const [workflowSearch, setWorkflowSearch] = useState("");
  const [steps, setSteps] = useState<WorkflowStepDraft[]>([createDefaultStep(1)]);
  const [importOpen, setImportOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const filteredWorkflows = useMemo(
    () =>
      workflows.filter((workflowItem) =>
        `${workflowItem.name} ${workflowItem.code}`.toLowerCase().includes(workflowSearch.toLowerCase())
      ),
    [workflows, workflowSearch]
  );

  async function loadPortals() {
    const portalList = await builderToPortalApi.listPortals();
    setPortals(portalList);
    if (!selectedPortalId && portalList[0]) {
      setSelectedPortalId(portalList[0].id);
    }
  }

  async function loadPortalConfig(portalId: number) {
    const [selectorList, workflowList] = await Promise.all([
      builderToPortalApi.listSelectors(portalId),
      builderToPortalApi.listWorkflows(portalId),
    ]);
    setSelectors(selectorList);
    setWorkflows(workflowList);
  }

  async function loadWorkflow(workflowId: number) {
    const details = await builderToPortalApi.getWorkflow(workflowId);
    setSelectedWorkflowId(details.workflow.id);
    setWorkflowName(details.workflow.name);
    setWorkflowCode(details.workflow.code);
    setWorkflowDescription(details.workflow.description || "");
    setSteps(details.steps.map(toDraftStep));
  }

  useEffect(() => {
    const draft = readWorkflowDraft<{
      portalId: number | null;
      workflowName: string;
      workflowCode: string;
      workflowDescription: string;
      steps: WorkflowStepDraft[];
    }>();
    if (!draft) return;
    setSelectedPortalId(draft.portalId);
    setWorkflowName(draft.workflowName || "");
    setWorkflowCode(draft.workflowCode || "");
    setWorkflowDescription(draft.workflowDescription || "");
    setSteps(draft.steps?.length ? draft.steps : [createDefaultStep(1)]);
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        await loadPortals();
      } catch (loadError) {
        showError(loadError instanceof Error ? loadError.message : "Failed to load workflow context");
      }
    })();
  }, []);

  useEffect(() => {
    if (!selectedPortalId) return;
    void (async () => {
      try {
        await loadPortalConfig(selectedPortalId);
      } catch (loadError) {
        showError(loadError instanceof Error ? loadError.message : "Failed to load selectors/workflows");
      }
    })();
  }, [selectedPortalId]);

  useEffect(() => {
    saveWorkflowDraft({
      portalId: selectedPortalId,
      workflowName,
      workflowCode,
      workflowDescription,
      steps,
    });
  }, [selectedPortalId, workflowName, workflowCode, workflowDescription, steps]);

  async function saveWorkflow() {
    const validationErrors = validateWorkflowDraft({
      name: workflowName,
      code: workflowCode,
      portalId: selectedPortalId,
      steps,
    });
    if (validationErrors.length > 0) {
      showError(validationErrors[0]);
      return;
    }
    if (!selectedPortalId) return;
    const payload: CreateWorkflowPayload = {
      portal_id: selectedPortalId,
      name: workflowName.trim(),
      code: workflowCode.trim(),
      description: workflowDescription.trim() || null,
      is_active: true,
      steps: steps.map((step, index) => toApiStep(step, index)),
    };

    setSaving(true);
    try {
      if (selectedWorkflowId) {
        await builderToPortalApi.updateWorkflow(selectedWorkflowId, payload);
        success("Workflow updated.");
      } else {
        await builderToPortalApi.createWorkflow(payload);
        success("Workflow created.");
      }
      clearWorkflowDraft();
      await loadPortalConfig(selectedPortalId);
    } catch (saveError) {
      showError(saveError instanceof Error ? saveError.message : "Failed to save workflow");
    } finally {
      setSaving(false);
    }
  }

  async function deleteWorkflow() {
    if (!selectedWorkflowId || !selectedPortalId) return;
    try {
      await builderToPortalApi.deleteWorkflow(selectedWorkflowId);
      success("Workflow deleted.");
      setSelectedWorkflowId(null);
      setWorkflowName("");
      setWorkflowCode("");
      setWorkflowDescription("");
      setSteps([createDefaultStep(1)]);
      clearWorkflowDraft();
      await loadPortalConfig(selectedPortalId);
    } catch (removeError) {
      showError(removeError instanceof Error ? removeError.message : "Failed to delete workflow");
    }
  }

  async function duplicateWorkflow() {
    if (!selectedWorkflowId || !selectedPortalId) return;
    try {
      const duplicated = await builderToPortalApi.duplicateWorkflow(selectedWorkflowId);
      success("Workflow duplicated.");
      await loadPortalConfig(selectedPortalId);
      await loadWorkflow(duplicated.id);
    } catch (duplicateError) {
      showError(duplicateError instanceof Error ? duplicateError.message : "Failed to duplicate workflow");
    }
  }

  async function exportWorkflow() {
    if (!selectedWorkflowId) return;
    try {
      const definition = await builderToPortalApi.exportWorkflow(selectedWorkflowId);
      const blob = new Blob([JSON.stringify(definition, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `${workflowCode || "workflow"}-export.json`;
      anchor.click();
      URL.revokeObjectURL(url);
      success("Workflow exported.");
    } catch (exportError) {
      showError(exportError instanceof Error ? exportError.message : "Failed to export workflow");
    }
  }

  return (
    <div className="max-w-7xl space-y-5">
      <BuilderPageHero
        title="Workflow Builder"
        description="Compose robust automation flows with reusable selectors, validation gates, retries, and runtime input binding."
        chips={["Visual Steps", "Draft Autosave", "JSON Import/Export"]}
      />

      <div className="grid gap-4 xl:grid-cols-[340px_minmax(0,1fr)]">
        <WorkflowLibraryPanel
          portals={portals}
          selectedPortalId={selectedPortalId}
          onPortalChange={setSelectedPortalId}
          workflowSearch={workflowSearch}
          onWorkflowSearchChange={setWorkflowSearch}
          workflows={filteredWorkflows}
          selectedWorkflowId={selectedWorkflowId}
          onWorkflowSelect={(workflowId) => void loadWorkflow(workflowId)}
        />

        <PanelCard
          title={selectedWorkflowId ? `Edit Workflow #${selectedWorkflowId}` : "Create Workflow"}
          subtitle="Visual automation steps with structured step-level controls"
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 text-sm font-medium text-slate-600 transition hover:bg-slate-50"
                onClick={() => {
                  setSelectedWorkflowId(null);
                  setWorkflowName("");
                  setWorkflowCode("");
                  setWorkflowDescription("");
                  setSteps([createDefaultStep(1)]);
                  clearWorkflowDraft();
                }}
              >
                <Plus className="h-4 w-4" />
                New
              </button>
              <button
                type="button"
                disabled={!selectedWorkflowId}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 text-sm font-medium text-slate-600 transition hover:bg-slate-50 disabled:opacity-60"
                onClick={() => void duplicateWorkflow()}
              >
                <Copy className="h-4 w-4" />
                Duplicate
              </button>
              <button
                type="button"
                disabled={!selectedWorkflowId}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 text-sm font-medium text-slate-600 transition hover:bg-slate-50 disabled:opacity-60"
                onClick={() => void exportWorkflow()}
              >
                <Download className="h-4 w-4" />
                Export
              </button>
              <button
                type="button"
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 text-sm font-medium text-slate-600 transition hover:bg-slate-50"
                onClick={() => setImportOpen(true)}
              >
                <Upload className="h-4 w-4" />
                Import
              </button>
              <button
                type="button"
                disabled={!selectedWorkflowId}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 text-sm font-medium text-slate-600 transition hover:border-red-200 hover:bg-red-50 hover:text-red-600 disabled:opacity-60"
                onClick={() => void deleteWorkflow()}
              >
                <Trash2 className="h-4 w-4" />
                Delete
              </button>
            </div>
          }
        >
          <div className="space-y-4">
            <div className="grid gap-3 md:grid-cols-2">
              <label className="space-y-1.5">
                <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Workflow Name
                </span>
                <input
                  value={workflowName}
                  onChange={(event) => setWorkflowName(event.target.value)}
                  className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-700 transition focus:border-sky-400 focus:bg-white focus:outline-none focus:ring-4 focus:ring-sky-100"
                />
              </label>
              <label className="space-y-1.5">
                <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Workflow Code
                </span>
                <input
                  value={workflowCode}
                  onChange={(event) =>
                    setWorkflowCode(event.target.value.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "-"))
                  }
                  className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-700 transition focus:border-sky-400 focus:bg-white focus:outline-none focus:ring-4 focus:ring-sky-100"
                />
              </label>
            </div>
            <label className="block space-y-1.5">
              <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Description
              </span>
              <textarea
                value={workflowDescription}
                onChange={(event) => setWorkflowDescription(event.target.value)}
                className="min-h-[86px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-700 transition focus:border-sky-400 focus:bg-white focus:outline-none focus:ring-4 focus:ring-sky-100"
              />
            </label>

            <WorkflowStepEditor selectors={selectors} steps={steps} onChange={setSteps} />

            <div>
              <button
                type="button"
                onClick={() => void saveWorkflow()}
                disabled={saving}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-slate-900 px-4 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:opacity-60"
              >
                <Save className="h-4 w-4" />
                {saving ? "Saving..." : "Save Workflow"}
              </button>
            </div>
          </div>
        </PanelCard>
      </div>

      <JsonImportDialog
        title="Import Workflow JSON"
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImport={async (jsonText) => {
          if (!selectedPortalId) {
            throw new Error("Select a portal before importing.");
          }
          const parsed = JSON.parse(jsonText) as { workflow?: Partial<CreateWorkflowPayload>; steps?: CreateWorkflowPayload["steps"] };
          const workflow = parsed.workflow;
          const stepList = parsed.steps || workflow?.steps;
          if (!workflow || !stepList || !workflow.name || !workflow.code) {
            throw new Error("Invalid workflow JSON payload.");
          }
          await builderToPortalApi.importWorkflow({
            portal_id: selectedPortalId,
            definition: {
              portal_id: selectedPortalId,
              name: workflow.name,
              code: workflow.code,
              description: workflow.description || null,
              is_active: workflow.is_active ?? true,
              steps: stepList,
            },
          });
          success("Workflow imported.");
          await loadPortalConfig(selectedPortalId);
        }}
      />
    </div>
  );
}

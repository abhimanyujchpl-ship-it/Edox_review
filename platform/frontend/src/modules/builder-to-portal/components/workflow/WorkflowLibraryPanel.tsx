import PanelCard from "../common/PanelCard";
import type { BuilderPortal, BuilderWorkflow } from "../../types/builderTypes";

type WorkflowLibraryPanelProps = {
  portals: BuilderPortal[];
  selectedPortalId: number | null;
  onPortalChange: (portalId: number | null) => void;
  workflowSearch: string;
  onWorkflowSearchChange: (value: string) => void;
  workflows: BuilderWorkflow[];
  selectedWorkflowId: number | null;
  onWorkflowSelect: (workflowId: number) => void;
};

export default function WorkflowLibraryPanel({
  portals,
  selectedPortalId,
  onPortalChange,
  workflowSearch,
  onWorkflowSearchChange,
  workflows,
  selectedWorkflowId,
  onWorkflowSelect,
}: WorkflowLibraryPanelProps) {
  const inputClass =
    "h-10 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-700 transition focus:border-sky-400 focus:bg-white focus:outline-none focus:ring-4 focus:ring-sky-100";

  return (
    <PanelCard title="Workflow Library" subtitle="Search and load workflow definitions">
      <div className="space-y-3">
        <select
          value={selectedPortalId ?? ""}
          onChange={(event) => onPortalChange(event.target.value ? Number(event.target.value) : null)}
          className={inputClass}
        >
          <option value="">Select Portal</option>
          {portals.map((portalItem) => (
            <option key={portalItem.id} value={portalItem.id}>
              {portalItem.name}
            </option>
          ))}
        </select>
        <input
          value={workflowSearch}
          onChange={(event) => onWorkflowSearchChange(event.target.value)}
          className={inputClass}
          placeholder="Search workflow name/code"
        />

        <div className="max-h-[500px] space-y-1.5 overflow-auto pr-1">
          {workflows.map((workflowItem) => (
            <button
              key={workflowItem.id}
              type="button"
              onClick={() => onWorkflowSelect(workflowItem.id)}
              className={`w-full rounded-xl border px-3 py-2.5 text-left transition ${selectedWorkflowId === workflowItem.id ? "border-slate-900 bg-slate-900 text-white shadow-sm shadow-slate-400/40" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"}`}
            >
              <p className="text-sm font-semibold">{workflowItem.name}</p>
              <p className="text-xs opacity-80">{workflowItem.code}</p>
            </button>
          ))}
          {workflows.length === 0 ? (
            <p className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3 py-2.5 text-sm text-slate-500">
              No workflows available for this portal.
            </p>
          ) : null}
        </div>
      </div>
    </PanelCard>
  );
}

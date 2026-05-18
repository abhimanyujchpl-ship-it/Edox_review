import { useEffect, useState } from "react";
import { PlayCircle } from "lucide-react";

import { useToast } from "../../../contexts/ToastContext";
import { builderToPortalApi } from "../api/builderToPortalApi";
import BuilderPageHero from "../components/common/BuilderPageHero";
import PanelCard from "../components/common/PanelCard";
import StatusBadge from "../components/common/StatusBadge";
import SimpleTable, { type TableColumn } from "../components/tables/SimpleTable";
import type { BuilderWorkflowRun } from "../types/builderTypes";
import { formatDateTime, formatDurationMs } from "../utils/formatters";

export default function ExecutionHistoryPage() {
  const { success, error: showError } = useToast();
  const [runs, setRuns] = useState<BuilderWorkflowRun[]>([]);
  const [loading, setLoading] = useState(true);

  async function loadRuns() {
    setLoading(true);
    try {
      setRuns(await builderToPortalApi.listRuns());
    } catch (loadError) {
      showError(loadError instanceof Error ? loadError.message : "Failed to load execution history");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadRuns();
  }, []);

  const columns: TableColumn<BuilderWorkflowRun>[] = [
    { key: "id", header: "Run", render: (row) => `#${row.id}` },
    { key: "workflow", header: "Workflow", render: (row) => `#${row.workflow_id}` },
    { key: "portal", header: "Portal", render: (row) => `#${row.portal_id}` },
    {
      key: "status",
      header: "Status",
      render: (row) => (
        <StatusBadge
          label={row.status}
          tone={row.status === "success" ? "emerald" : row.status === "failed" ? "red" : row.status === "running" ? "blue" : "slate"}
        />
      ),
    },
    { key: "user", header: "Started By", render: (row) => row.user_id },
    { key: "started", header: "Started At", render: (row) => formatDateTime(row.started_at) },
    { key: "completed", header: "Completed At", render: (row) => formatDateTime(row.completed_at) },
    { key: "duration", header: "Duration", render: (row) => formatDurationMs(row.duration_ms) },
    {
      key: "rerun",
      header: "Rerun",
      render: (row) => (
        <button
          type="button"
          onClick={async () => {
            try {
              await builderToPortalApi.runWorkflow(row.workflow_id, {
                runtime_inputs: row.runtime_inputs || {},
                headless_mode: true,
                debug_mode: false,
              });
              success(`Workflow #${row.workflow_id} re-run queued.`);
              await loadRuns();
            } catch (rerunError) {
              showError(rerunError instanceof Error ? rerunError.message : "Failed to rerun workflow");
            }
          }}
          className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-600 transition hover:bg-slate-50"
        >
          <PlayCircle className="w-3.5 h-3.5" />
          Rerun
        </button>
      ),
    },
  ];

  return (
    <div className="max-w-7xl space-y-5">
      <BuilderPageHero
        title="Execution History"
        description="Audit past workflow runs with runtime context, status signals, duration tracking, and one-click replay actions."
        chips={["Run Audit Trail", "Fast Re-run"]}
      />
      <PanelCard title="Run History">
        <SimpleTable
          columns={columns}
          rows={runs}
          emptyMessage={loading ? "Loading workflow runs..." : "No workflow runs yet."}
        />
      </PanelCard>
    </div>
  );
}

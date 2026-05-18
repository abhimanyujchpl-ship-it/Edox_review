import { useEffect, useMemo, useState } from "react";
import { Bot, FolderKanban, Logs, PlayCircle, Unplug } from "lucide-react";
import { Link } from "react-router-dom";

import { builderToPortalApi } from "../api/builderToPortalApi";
import StatCard from "../components/cards/StatCard";
import BuilderPageHero from "../components/common/BuilderPageHero";
import PanelCard from "../components/common/PanelCard";
import StatusBadge from "../components/common/StatusBadge";
import type { BuilderPortal, BuilderWorkflow, BuilderWorkflowRun } from "../types/builderTypes";

type DashboardState = {
  portals: BuilderPortal[];
  workflows: BuilderWorkflow[];
  runs: BuilderWorkflowRun[];
};

export default function BuilderDashboardPage() {
  const [state, setState] = useState<DashboardState>({ portals: [], workflows: [], runs: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const portals = await builderToPortalApi.listPortals();
        const workflowList = await Promise.all(portals.map((portal) => builderToPortalApi.listWorkflows(portal.id)));
        const runs = await builderToPortalApi.listRuns();
        setState({
          portals,
          workflows: workflowList.flat(),
          runs,
        });
      } catch (loadError) {
        setError(loadError instanceof Error ? loadError.message : "Failed to load dashboard");
      } finally {
        setLoading(false);
      }
    }
    void load();
  }, []);

  const runStats = useMemo(() => {
    const totals = {
      running: 0,
      success: 0,
      failed: 0,
    };
    state.runs.forEach((runItem) => {
      if (runItem.status === "running") totals.running += 1;
      if (runItem.status === "success") totals.success += 1;
      if (runItem.status === "failed") totals.failed += 1;
    });
    return totals;
  }, [state.runs]);

  return (
    <div className="max-w-7xl space-y-5">
      <BuilderPageHero
        title="Builder to Portal Dashboard"
        description="Operate portal automations like a SaaS control plane. Track inventory, monitor run health, and jump into build or runtime tasks without losing context."
        chips={["Config-driven", "Multi-portal", "Runtime Observability"]}
        actions={<StatusBadge label={loading ? "syncing" : "live"} tone={loading ? "blue" : "emerald"} />}
      />

      {error ? (
        <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>
      ) : null}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <StatCard
          label="Portals"
          value={state.portals.length}
          icon={Unplug}
          toneClass="from-blue-500 to-cyan-600"
          hint="Connected endpoints"
        />
        <StatCard
          label="Workflows"
          value={state.workflows.length}
          icon={FolderKanban}
          toneClass="from-emerald-500 to-teal-600"
          hint="Reusable flow definitions"
        />
        <StatCard
          label="Runs"
          value={state.runs.length}
          icon={Bot}
          toneClass="from-indigo-500 to-blue-700"
          hint="All-time executions"
        />
        <StatCard
          label="Running"
          value={runStats.running}
          icon={PlayCircle}
          toneClass="from-amber-500 to-orange-600"
          hint="Active executions"
        />
        <StatCard
          label="Failed"
          value={runStats.failed}
          icon={Logs}
          toneClass="from-rose-500 to-red-700"
          hint="Needs investigation"
        />
      </div>

      <PanelCard
        title="Quick Journey"
        subtitle="Move through setup in a clean, predictable sequence"
        actions={<StatusBadge label={loading ? "loading" : "ready"} tone={loading ? "blue" : "emerald"} />}
      >
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <DashboardLinkCard
            title="1. Create Portal"
            desc="Configure URLs, auth flags, and defaults."
            to="/module/builder-to-portal/portals"
          />
          <DashboardLinkCard
            title="2. Build Selectors"
            desc="Paste inspected HTML and generate selectors."
            to="/module/builder-to-portal/selectors"
          />
          <DashboardLinkCard
            title="3. Compose Workflow"
            desc="Create visual step-by-step workflow config."
            to="/module/builder-to-portal/workflows"
          />
          <DashboardLinkCard
            title="4. Run & Debug"
            desc="Execute with runtime inputs and credentials."
            to="/module/builder-to-portal/test-run"
          />
          <DashboardLinkCard
            title="5. Inspect Outputs"
            desc="Review logs, sessions, and generated files."
            to="/module/builder-to-portal/execution-history"
          />
        </div>
      </PanelCard>

      <PanelCard title="Recent Runs" subtitle="Latest workflow executions">
        <div className="space-y-3">
          {state.runs.slice(0, 8).map((runItem) => (
            <div
              key={runItem.id}
              className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-3"
            >
              <div>
                <p className="text-sm font-semibold text-slate-800">Run #{runItem.id}</p>
                <p className="text-xs text-slate-500">
                  Workflow #{runItem.workflow_id} / Portal #{runItem.portal_id}
                </p>
              </div>
              <StatusBadge
                label={runItem.status}
                tone={
                  runItem.status === "failed"
                    ? "red"
                    : runItem.status === "success"
                      ? "emerald"
                      : runItem.status === "running"
                        ? "blue"
                        : "slate"
                }
              />
            </div>
          ))}
          {state.runs.length === 0 ? (
            <p className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-3 text-sm text-slate-500">
              No workflow runs recorded yet.
            </p>
          ) : null}
        </div>
      </PanelCard>
    </div>
  );
}

function DashboardLinkCard({ title, desc, to }: { title: string; desc: string; to: string }) {
  return (
    <Link
      to={to}
      className="group rounded-xl border border-slate-200 bg-white p-3 transition-all hover:-translate-y-0.5 hover:border-slate-300 hover:shadow-md"
    >
      <p className="text-sm font-semibold text-slate-800">{title}</p>
      <p className="mt-1.5 text-xs text-slate-500">{desc}</p>
      <p className="mt-2 text-[11px] font-semibold text-sky-700 opacity-0 transition group-hover:opacity-100">
        Open setup step
      </p>
    </Link>
  );
}

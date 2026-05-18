import { useEffect, useState } from "react";
import { XCircle } from "lucide-react";

import { useToast } from "../../../contexts/ToastContext";
import { builderToPortalApi } from "../api/builderToPortalApi";
import BuilderPageHero from "../components/common/BuilderPageHero";
import PanelCard from "../components/common/PanelCard";
import SimpleTable, { type TableColumn } from "../components/tables/SimpleTable";
import type { BuilderSession } from "../types/builderTypes";
import { formatDateTime } from "../utils/formatters";

export default function SessionsPage() {
  const { success, error: showError } = useToast();
  const [sessions, setSessions] = useState<BuilderSession[]>([]);
  const [loading, setLoading] = useState(true);

  async function loadSessions() {
    setLoading(true);
    try {
      setSessions(await builderToPortalApi.listSessions());
    } catch (loadError) {
      showError(loadError instanceof Error ? loadError.message : "Failed to load sessions");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadSessions();
  }, []);

  const columns: TableColumn<BuilderSession>[] = [
    { key: "id", header: "Session ID", render: (row) => row.id },
    { key: "portal_id", header: "Portal", render: (row) => `#${row.portal_id}` },
    { key: "user_id", header: "User", render: (row) => row.user_id },
    { key: "company_id", header: "Company", render: (row) => row.company_id ?? "-" },
    {
      key: "status",
      header: "Status",
      render: (row) => (
        <span
          className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${row.status === "open" ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-slate-200 bg-slate-50 text-slate-600"}`}
        >
          {row.status}
        </span>
      ),
    },
    { key: "current_url", header: "Current URL", render: (row) => row.current_url || "-" },
    { key: "last_activity_at", header: "Last Activity", render: (row) => formatDateTime(row.last_activity_at) },
    {
      key: "action",
      header: "Action",
      render: (row) => (
        <button
          type="button"
          onClick={async () => {
            try {
              await builderToPortalApi.closeSession(row.id);
              success(`Session #${row.id} closed.`);
              await loadSessions();
            } catch (closeError) {
              showError(closeError instanceof Error ? closeError.message : "Failed to close session");
            }
          }}
          className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-600 transition hover:border-red-200 hover:bg-red-50 hover:text-red-600"
        >
          <XCircle className="w-3.5 h-3.5" />
          Close
        </button>
      ),
    },
  ];

  return (
    <div className="max-w-7xl space-y-5">
      <BuilderPageHero
        title="Sessions"
        description="Track active browser sessions, spot stale contexts quickly, and close sessions safely to protect runtime capacity."
        chips={["Live Session Tracking", "Cleanup Controls"]}
      />
      <PanelCard title="Active and Historical Sessions">
        <SimpleTable
          columns={columns}
          rows={sessions}
          emptyMessage={loading ? "Loading sessions..." : "No sessions available."}
        />
      </PanelCard>
    </div>
  );
}

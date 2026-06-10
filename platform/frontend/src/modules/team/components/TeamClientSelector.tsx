import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";

import { SELECTED_LICENSE_EVENT } from "../../../lib/authStorage";
import { getTeamClientDropdown, teamErrorMessage, type TeamClientDropdownOption } from "../api";
import { useTeamContext } from "../TeamContext";

const VISIBLE_PATH_PREFIXES = [
  "/team/dashboard",
  "/team/projects",
  "/team/tasks",
  "/team/calendar",
  "/team/approvals",
  "/team/checklist",
  "/team/activity",
  "/team/attachments",
  "/team/share-links",
  "/team/dashboard/saved-views",
  "/team/dashboard/search",
  "/team/admin",
  "/module/team/dashboard",
  "/module/team/projects",
  "/module/team/tasks",
  "/module/team/calendar",
  "/module/team/approvals",
  "/module/team/checklist",
  "/module/team/activity",
  "/module/team/attachments",
  "/module/team/share-links",
  "/module/team/dashboard/saved-views",
  "/module/team/dashboard/search",
  "/module/team/admin",
];

function shouldShowTeamClientSelector(pathname: string) {
  return VISIBLE_PATH_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

export default function TeamClientSelector() {
  const location = useLocation();
  const { selectedClientId, setSelectedClientId } = useTeamContext();
  const [clients, setClients] = useState<TeamClientDropdownOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  const isVisible = shouldShowTeamClientSelector(location.pathname);
  const selectedClient = clients.find((item) => item.id === selectedClientId) || null;

  useEffect(() => {
    if (!isVisible) return undefined;

    let disposed = false;

    async function loadClients() {
      setLoading(true);
      setLoadError("");
      try {
        const rows = await getTeamClientDropdown();
        if (disposed) return;
        setClients(rows);
        if (selectedClientId && !rows.some((item) => item.id === selectedClientId)) {
          setSelectedClientId(null);
        }
      } catch (error) {
        if (disposed) return;
        setClients([]);
        setLoadError(teamErrorMessage(error, "Client filter unavailable."));
      } finally {
        if (!disposed) {
          setLoading(false);
        }
      }
    }

    void loadClients();

    const handleRefresh = () => {
      void loadClients();
    };

    window.addEventListener(SELECTED_LICENSE_EVENT, handleRefresh);
    window.addEventListener("focus", handleRefresh);
    return () => {
      disposed = true;
      window.removeEventListener(SELECTED_LICENSE_EVENT, handleRefresh);
      window.removeEventListener("focus", handleRefresh);
    };
  }, [isVisible, selectedClientId, setSelectedClientId]);

  if (!isVisible) {
    return null;
  }

  return (
    <select
      value={selectedClientId ?? ""}
      onChange={(event) => setSelectedClientId(event.target.value ? Number(event.target.value) : null)}
      className="h-8 min-w-[280px] rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-slate-300"
      disabled={loading || (!clients.length && !loadError)}
      title={selectedClient?.label || "All Clients"}
    >
      <option value="">
        {loading
          ? "Loading clients..."
          : loadError
            ? "Client filter unavailable"
            : "All Clients"}
      </option>
      {clients.map((client) => (
        <option key={client.id} value={client.id}>
          {client.label || `Client ${client.id}`}
        </option>
      ))}
    </select>
  );
}

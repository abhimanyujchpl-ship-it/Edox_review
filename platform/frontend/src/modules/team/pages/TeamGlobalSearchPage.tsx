import { useEffect, useState } from "react";
import { RefreshCw, Search } from "lucide-react";
import { useNavigate } from "react-router-dom";

import { useToast } from "../../../contexts/ToastContext";
import { formatDateTime } from "../../../lib/utils";
import { getTeamRecentSearchItems, getTeamSearch, teamErrorMessage, type TeamSearchResult } from "../api";
import TeamDataTable from "../components/TeamDataTable";
import { TeamBadge, TeamEmptyState, TeamLoadingState, TeamPageHeader, TeamPanel, teamInputClass, teamPrimaryButtonClass, teamSecondaryButtonClass } from "../components/TeamScaffold";
import { useTeamSelectedClientId } from "../teamSelection";

function resultTitle(row: TeamSearchResult) {
  return row.name || row.title || row.message || `${row.kind} ${row.id}`;
}

export default function TeamGlobalSearchPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const { selectedClientId } = useTeamSelectedClientId();
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<TeamSearchResult[]>([]);
  const [recent, setRecent] = useState<TeamSearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);

  async function loadRecent() {
    try {
      setRecent(await getTeamRecentSearchItems());
    } catch {
      setRecent([]);
    }
  }

  useEffect(() => {
    void loadRecent();
  }, []);

  async function runSearch(value = query) {
    const trimmed = value.trim();
    if (!trimmed) return toast.error("Enter a TEAM search term.");
    setLoading(true);
    try {
      setRows(await getTeamSearch(trimmed, selectedClientId));
      setSearched(true);
    } catch (error) {
      toast.error(teamErrorMessage(error, "Could not run TEAM search."));
    } finally {
      setLoading(false);
    }
  }

  function open(row: TeamSearchResult) {
    if (row.kind === "project") navigate(`/team/projects/${row.id}`);
    else if (row.kind === "task") navigate(`/team/tasks/${row.id}`);
    else if (row.kind === "client") navigate(`/team/clients?company_id=${row.client_id || row.id}`);
    else if (row.kind === "approval") navigate("/team/approvals");
    else if (row.kind === "checklist") navigate("/team/checklist");
    else if (row.kind === "chat") navigate("/team/chat");
  }

  const visibleRows = searched ? rows : recent;

  return (
    <div className="space-y-4">
      <TeamPageHeader
        title="Global Search"
        description="Search TEAM projects, tasks, clients, approvals, checklist items, and licensed chat messages."
        actions={
          <>
            <input value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") void runSearch(); }} className={`${teamInputClass} min-w-[260px]`} placeholder="Search TEAM" />
            <button onClick={() => void runSearch()} className={teamPrimaryButtonClass}><Search className="mr-2 h-4 w-4" /> Search</button>
            <button onClick={loadRecent} className={teamSecondaryButtonClass}><RefreshCw className="mr-2 h-4 w-4" /> Recent</button>
          </>
        }
      />

      <TeamPanel title={searched ? "Search Results" : "Recent Items"}>
        {loading ? <TeamLoadingState message="Searching TEAM..." /> : visibleRows.length === 0 ? <TeamEmptyState message={searched ? "No TEAM results matched your search." : "No recent TEAM items found."} /> : (
          <TeamDataTable
            rows={visibleRows}
            rowKey={(row) => `${row.kind}-${row.id}`}
            columns={[
              { key: "kind", header: "Type", render: (row) => <TeamBadge label={row.kind} tone="sky" /> },
              { key: "title", header: "Result", render: (row) => <button onClick={() => open(row)} className="text-left font-semibold text-slate-800 hover:text-slate-950">{resultTitle(row)}</button> },
              { key: "client", header: "Client", render: (row) => row.client_name || "-" },
              { key: "context", header: "Context", render: (row) => row.project_name || row.message || "-" },
              { key: "updated", header: "When", render: (row) => formatDateTime(row.updated_at || row.created_at || null) },
              { key: "open", header: "Action", render: (row) => <button onClick={() => open(row)} className={teamSecondaryButtonClass}>Open</button> },
            ]}
          />
        )}
      </TeamPanel>
    </div>
  );
}

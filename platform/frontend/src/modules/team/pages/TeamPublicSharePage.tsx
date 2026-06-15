import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";

import { useToast } from "../../../contexts/ToastContext";
import { getTeamPublicShareMeta, getTeamPublicShareTasks, teamErrorMessage, unlockTeamPublicShare, type TeamPublicShareMeta } from "../api";
import { TeamBadge, TeamEmptyState, TeamLoadingState, TeamPanel, teamInputClass, teamPrimaryButtonClass } from "../components/TeamScaffold";

function label(value: string) {
  return value.replace(/_/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
}

export default function TeamPublicSharePage() {
  const { slug = "" } = useParams();
  const toast = useToast();
  const [meta, setMeta] = useState<TeamPublicShareMeta | null>(null);
  const [rows, setRows] = useState<Array<Record<string, unknown>>>([]);
  const [password, setPassword] = useState("");
  const [unlocked, setUnlocked] = useState(false);
  const [loading, setLoading] = useState(true);

  async function load(withPassword?: string) {
    setLoading(true);
    try {
      const nextMeta = await getTeamPublicShareMeta(slug);
      setMeta(nextMeta);
      if (!nextMeta.requires_password || withPassword) {
        setRows(await getTeamPublicShareTasks(slug, withPassword));
        setUnlocked(true);
      }
    } catch (error) {
      toast.error(teamErrorMessage(error, "Could not open this TEAM share link."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, [slug]);

  async function unlock() {
    if (!password) return toast.error("Enter the share link password.");
    try {
      await unlockTeamPublicShare(slug, password);
      await load(password);
    } catch (error) {
      toast.error(teamErrorMessage(error, "Invalid share link password."));
    }
  }

  const columns = rows[0] ? Object.keys(rows[0]) : [];

  return (
    <main className="min-h-screen bg-slate-100 px-4 py-8">
      <div className="mx-auto max-w-6xl space-y-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">EDOX TEAM Share</p>
              <h1 className="mt-2 text-2xl font-bold text-slate-900">{meta?.name || "Shared Tasks"}</h1>
              <p className="mt-1 text-sm text-slate-500">Public snapshot view. This page does not expose the internal TEAM workspace.</p>
            </div>
            {meta ? <TeamBadge label={meta.requires_password ? "Password Protected" : "Open Snapshot"} tone={meta.requires_password ? "amber" : "emerald"} /> : null}
          </div>
        </div>

        {loading ? (
          <TeamPanel><TeamLoadingState message="Loading shared snapshot..." /></TeamPanel>
        ) : meta?.requires_password && !unlocked ? (
          <TeamPanel title="Password Required" description="Enter the password provided by the TEAM workspace user.">
            <div className="flex max-w-md gap-2">
              <input value={password} onChange={(event) => setPassword(event.target.value)} type="password" className={teamInputClass} placeholder="Share password" />
              <button onClick={unlock} className={teamPrimaryButtonClass}>Unlock</button>
            </div>
          </TeamPanel>
        ) : rows.length === 0 ? (
          <TeamPanel><TeamEmptyState message="No tasks are available in this shared snapshot." /></TeamPanel>
        ) : (
          <TeamPanel title="Shared Task Snapshot" description={meta?.expires_at ? `Expires ${new Date(meta.expires_at).toLocaleString()}` : "No expiry set"}>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                    {columns.map((column) => <th key={column} className="px-3 py-2 font-semibold">{label(column)}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row, index) => (
                    <tr key={index} className="border-t border-slate-100">
                      {columns.map((column) => <td key={column} className="px-3 py-2 text-slate-700">{String(row[column] ?? "-")}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </TeamPanel>
        )}
      </div>
    </main>
  );
}

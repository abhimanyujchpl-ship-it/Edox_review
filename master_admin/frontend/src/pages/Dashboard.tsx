import { useEffect, useState } from "react";
import axios from "axios";

import { api } from "../lib/api";
import { MaCard, MaEmpty, MaSkeletonTable } from "../components/master-admin/MaUi";
import { useMaToast } from "../components/master-admin/MaToast";

export function Dashboard() {
  const { show } = useMaToast();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const r = await api.get("/master-admin/dashboard/stats");
      const payload = r.data?.data || r.data || {};
      setData({
        totalLicenses: payload.totalLicenses ?? payload.cards?.total_licenses ?? 0,
        activeLicenses: payload.activeLicenses ?? payload.cards?.active_licenses ?? 0,
        revokedLicenses: payload.revokedLicenses ?? payload.cards?.expired_or_revoked_licenses ?? 0,
        expiredLicenses: payload.expiredLicenses ?? 0,
        expiringSoon: payload.expiringSoonLicenses ?? payload.expiringSoon ?? 0,
        totalUsers: payload.totalUsers ?? payload.cards?.total_users ?? 0,
        activeUsers: payload.activeUsers ?? 0,
        inactiveUsers: payload.inactiveUsers ?? 0,
        totalWorkspaces: payload.totalWorkspaces ?? payload.cards?.total_workspaces ?? 0,
        recentActivity: payload.recentActivity ?? payload.recent_license_activity ?? [],
      });
    } catch (err) {
      const msg = axios.isAxiosError(err)
        ? (err.response?.data?.message || err.response?.data?.detail || err.message)
        : "Failed to load dashboard";
      const readable = typeof msg === "string" ? msg : "Failed to load dashboard";
      setError(readable);
      show(readable, "error");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  if (loading) {
    return <MaSkeletonTable />;
  }

  if (error) {
    return (
      <section className="page">
        <h1 className="page-title">Dashboard</h1>
        <MaEmpty title="Dashboard unavailable" description={error} />
        <div><button onClick={load}>Retry</button></div>
      </section>
    );
  }

  return (
    <section className="page">
      <h1 className="page-title">Dashboard</h1>
      <p className="page-subtitle">Overview of licenses, workspaces, and user access activity.</p>

      <div className="stats-grid">
        <MaCard title="Total Users"><p className="stat-value">{data.totalUsers}</p></MaCard>
        <MaCard title="Active Users"><p className="stat-value">{data.activeUsers}</p></MaCard>
        <MaCard title="Inactive Users"><p className="stat-value">{data.inactiveUsers}</p></MaCard>
        <MaCard title="Total Licenses"><p className="stat-value">{data.totalLicenses}</p></MaCard>
        <MaCard title="Active Licenses"><p className="stat-value">{data.activeLicenses}</p></MaCard>
        <MaCard title="Revoked Licenses"><p className="stat-value">{data.revokedLicenses}</p></MaCard>
        <MaCard title="Expired Licenses"><p className="stat-value">{data.expiredLicenses}</p></MaCard>
        <MaCard title="Expiring Soon"><p className="stat-value">{data.expiringSoon}</p></MaCard>
        <MaCard title="Total Workspaces"><p className="stat-value">{data.totalWorkspaces}</p></MaCard>
      </div>

      <section className="table-section">
        <h2 className="section-title">Recent License Activity</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>License</th>
                <th>Action</th>
                <th>Message</th>
                <th>Actor</th>
              </tr>
            </thead>
            <tbody>
              {data.recentActivity.length === 0 ? (
                <tr><td colSpan={4}>No recent activity</td></tr>
              ) : data.recentActivity.map((a: any, i: number) => (
                <tr key={i}>
                  <td>{a.licenseId ?? a.license_id}</td>
                  <td>{a.action}</td>
                  <td>{a.message}</td>
                  <td>{a.actor}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </section>
  );
}

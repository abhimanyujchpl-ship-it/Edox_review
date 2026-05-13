import { useEffect, useMemo, useState } from "react";

import "../../rent/tracker-rent.css";
import FarMethodSelector from "../components/FarMethodSelector.jsx";
import { getSelectedTrackerEntityId, subscribeTrackerEntityChange } from "../../common/trackerEntity.js";
import { getFarMethod, subscribeFarMethodChange } from "../services/farMethodState.js";

const API_BASE = import.meta.env.VITE_TRACKER_API_BASE_URL || "http://127.0.0.1:5101/api";
const ENTITY_REQUIRED_MESSAGE = "Please select an entity to continue";

function authHeaders() {
  const token = localStorage.getItem("token") || localStorage.getItem("platform_auth_token") || "";
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function fetchJson(path) {
  const response = await fetch(`${API_BASE}${path}`, { headers: { ...authHeaders() } });
  if (!response.ok) {
    const raw = await response.text();
    throw new Error(raw || `Request failed: ${response.status}`);
  }
  return response.json();
}

function addEntityToPath(path, entityId) {
  const joiner = String(path).includes("?") ? "&" : "?";
  return `${path}${joiner}entity_id=${encodeURIComponent(entityId)}`;
}

function toMoney(value) {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(Number(value || 0));
}

export default function Dashboard() {
  const [selectedEntityId, setSelectedEntityId] = useState(() => getSelectedTrackerEntityId());
  const [assets, setAssets] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [farMethod, setFarMethod] = useState(() => getFarMethod());

  useEffect(() => subscribeTrackerEntityChange((id) => setSelectedEntityId(id)), []);
  useEffect(() => subscribeFarMethodChange((method) => setFarMethod(method)), []);

  useEffect(() => {
    if (!selectedEntityId) {
      setAssets([]);
      setError(ENTITY_REQUIRED_MESSAGE);
      return;
    }
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError("");
      try {
        const response = await fetchJson(addEntityToPath(`/fixed-assets/assets?method=${encodeURIComponent(farMethod)}`, selectedEntityId));
        if (!cancelled) setAssets(Array.isArray(response) ? response : []);
      } catch (requestError) {
        if (!cancelled) setError(requestError instanceof Error ? requestError.message : "Failed to load assets.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => { cancelled = true; };
  }, [selectedEntityId, farMethod]);

  const summary = useMemo(() => {
    const total = assets.length;
    const active = assets.filter((asset) => String(asset.status || "").toLowerCase() === "active").length;
    const underRepair = assets.filter((asset) => String(asset.status || "").toLowerCase() === "under repair").length;
    const disposed = assets.filter((asset) => String(asset.status || "").toLowerCase() === "disposed").length;
    const totalValue = assets.reduce((sum, asset) => sum + Number(asset.totalValue || 0), 0);
    const netValue = assets.reduce((sum, asset) => sum + Number(asset.netValue || 0), 0);
    return { total, active, underRepair, disposed, totalValue, netValue };
  }, [assets]);

  const categorySummary = useMemo(() => {
    const map = new Map();
    assets.forEach((asset) => {
      const key = String(asset.category || "Uncategorized");
      const prev = map.get(key) || { count: 0, total: 0 };
      map.set(key, { count: prev.count + 1, total: prev.total + Number(asset.totalValue || 0) });
    });
    return [...map.entries()].map(([category, value]) => ({ category, ...value })).sort((a, b) => b.total - a.total);
  }, [assets]);

  const statusSummary = useMemo(() => {
    const map = new Map();
    assets.forEach((asset) => {
      const key = String(asset.status || "Unknown");
      map.set(key, (map.get(key) || 0) + 1);
    });
    return [...map.entries()].map(([status, count]) => ({ status, count })).sort((a, b) => b.count - a.count);
  }, [assets]);

  const recentAssets = useMemo(() => assets.slice(0, 8), [assets]);

  return (
    <main className="content-area">
      <section className="panel-card records-panel">
        <div className="section-head">
          <h1>Fixed Assets Dashboard</h1>
          <p className="muted">{assets.length} assets tracked</p>
        </div>
        <div className="records-filter-row">
          <FarMethodSelector value={farMethod} onChange={setFarMethod} />
        </div>
        {loading ? <p className="status info">Loading dashboard...</p> : null}
        {error ? <p className="status error">{error}</p> : null}

        <div className="module-live-grid" style={{ gridTemplateColumns: "repeat(6, minmax(140px, 1fr))", marginBottom: "12px" }}>
          <article className="panel-card"><h2>Total Assets</h2><p className="muted">{summary.total}</p></article>
          <article className="panel-card"><h2>Active Assets</h2><p className="muted">{summary.active}</p></article>
          <article className="panel-card"><h2>Under Repair</h2><p className="muted">{summary.underRepair}</p></article>
          <article className="panel-card"><h2>Disposed Assets</h2><p className="muted">{summary.disposed}</p></article>
          <article className="panel-card"><h2>Total Asset Value</h2><p className="muted">{toMoney(summary.totalValue)}</p></article>
          <article className="panel-card"><h2>Net Carrying Value</h2><p className="muted">{toMoney(summary.netValue)}</p></article>
        </div>

        <div className="module-live-grid" style={{ gridTemplateColumns: "1fr 1fr", marginBottom: "12px" }}>
          <article className="panel-card">
            <div className="section-head"><h2>Category Summary</h2></div>
            <div className="table-wrap">
              <table className="module-table">
                <thead><tr><th>Category</th><th>Assets</th><th>Total Value</th></tr></thead>
                <tbody>
                  {categorySummary.map((row) => <tr key={row.category}><td>{row.category}</td><td>{row.count}</td><td>{toMoney(row.total)}</td></tr>)}
                  {!categorySummary.length ? <tr><td colSpan={3} className="empty-row muted">No category data.</td></tr> : null}
                </tbody>
              </table>
            </div>
          </article>
          <article className="panel-card">
            <div className="section-head"><h2>Asset Status Summary</h2></div>
            <div className="table-wrap">
              <table className="module-table">
                <thead><tr><th>Status</th><th>Count</th></tr></thead>
                <tbody>
                  {statusSummary.map((row) => <tr key={row.status}><td>{row.status}</td><td>{row.count}</td></tr>)}
                  {!statusSummary.length ? <tr><td colSpan={2} className="empty-row muted">No status data.</td></tr> : null}
                </tbody>
              </table>
            </div>
          </article>
        </div>

        <article className="panel-card">
          <div className="section-head"><h2>Recent Assets</h2></div>
          <div className="table-wrap recent-assets-wrap">
            <table className="module-table">
              <thead><tr><th>Asset Code</th><th>Description</th><th>Category</th><th>Location</th><th>Status</th><th>Total Value</th><th>Net Value</th></tr></thead>
              <tbody>
                {recentAssets.map((asset) => (
                  <tr key={asset.id || asset.assetCode}>
                    <td>{asset.assetCode || "-"}</td>
                    <td>{asset.description || "-"}</td>
                    <td>{asset.category || "-"}</td>
                    <td>{asset.location || "-"}</td>
                    <td>{asset.status || "-"}</td>
                    <td>{toMoney(asset.totalValue)}</td>
                    <td>{toMoney(asset.netValue)}</td>
                  </tr>
                ))}
                {!recentAssets.length ? <tr><td colSpan={7} className="empty-row muted">No recent assets.</td></tr> : null}
              </tbody>
            </table>
          </div>
        </article>
      </section>
    </main>
  );
}

import { useEffect, useMemo, useState } from "react";
import { useLocation } from "react-router-dom";
import "./tracker-dashboard.css";
import {
  getSelectedTrackerEntityId,
  subscribeTrackerEntityChange
} from "../common/trackerEntity.js";

const API_BASE = (import.meta.env.VITE_TRACKER_API_BASE_URL as string | undefined) || "http://127.0.0.1:5101/api";
const ENTITY_REQUIRED_MESSAGE = "Please select an entity to continue";

function authHeaders(): Record<string, string> {
  const token = localStorage.getItem("token") || localStorage.getItem("platform_auth_token") || "";
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function fetchJson<T>(path: string): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, { headers: { ...authHeaders() } });
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(txt || `Request failed: ${res.status}`);
  }
  return (await res.json()) as T;
}

function addEntityToPath(path: string, entityId: string) {
  const joiner = path.includes("?") ? "&" : "?";
  return `${path}${joiner}entity_id=${encodeURIComponent(entityId)}`;
}

function money(value: unknown) {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(Number(value || 0));
}

type DashboardSummary = Record<string, { records: number; pending: number; amount: number }>;
type Activity = { action?: string; module_type?: string; title?: string; activity_time?: string };
type DashboardResponse = { summary: DashboardSummary; activity: Activity[] };
type TbResponse = { status: string; totals: { debit: number; credit: number; difference: number }; note?: string };

const CARD_MAP = [
  { key: "rent", title: "Rent" },
  { key: "insurance", title: "Insurance" },
  { key: "prepaidExpenses", title: "Prepaid Expenses" },
  { key: "loans", title: "Loans" },
  { key: "investments", title: "Investments" },
  { key: "deposits", title: "Deposits" },
  { key: "shareCapital", title: "Share Capital" },
  { key: "provisions", title: "Provisions" }
] as const;

export default function TrackerDashboardPage() {
  const location = useLocation();
  const [selectedEntityId, setSelectedEntityId] = useState(() => getSelectedTrackerEntityId());
  const [dashboard, setDashboard] = useState<DashboardResponse | null>(null);
  const [tb, setTb] = useState<TbResponse | null>(null);
  const [error, setError] = useState("");

  useEffect(() => subscribeTrackerEntityChange((id) => setSelectedEntityId(id)), []);

  const overviewModuleKey = useMemo(() => {
    const m = location.pathname.match(/\/module\/tracker\/masters\/([^/]+)\/overview$/);
    return m?.[1] || null;
  }, [location.pathname]);

  const overviewSummaryKey = useMemo(() => {
    if (!overviewModuleKey) return null;
    const routeToSummary: Record<string, string> = {
      "prepaid-expenses": "prepaidExpenses",
      "share-capital": "shareCapital"
    };
    return routeToSummary[overviewModuleKey] || overviewModuleKey;
  }, [overviewModuleKey]);

  const activeCardConfig = useMemo(() => {
    if (!overviewSummaryKey) return null;
    return CARD_MAP.find((card) => card.key === overviewSummaryKey) || null;
  }, [overviewSummaryKey]);

  useEffect(() => {
    (async () => {
      if (!selectedEntityId) {
        setDashboard(null);
        setTb(null);
        setError(ENTITY_REQUIRED_MESSAGE);
        return;
      }
      try {
        setError("");
        const [d, t] = await Promise.all([
          fetchJson<DashboardResponse>(addEntityToPath("/dashboard", selectedEntityId)),
          fetchJson<TbResponse>(addEntityToPath("/validation/tb-mock", selectedEntityId))
        ]);
        setDashboard(d);
        setTb(t);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to load dashboard");
      }
    })();
  }, [selectedEntityId]);

  const cards = useMemo(() => {
    const summary = dashboard?.summary || {};
    return CARD_MAP.map((card) => ({
      title: card.title,
      records: Number(summary?.[card.key]?.records || 0),
      pending: Number(summary?.[card.key]?.pending || 0),
      amount: Number(summary?.[card.key]?.amount || 0)
    }));
  }, [dashboard]);

  const overviewCard = useMemo(() => {
    if (!activeCardConfig) return null;
    return cards.find((card) => card.title === activeCardConfig.title) || null;
  }, [activeCardConfig, cards]);

  const visibleActivity = useMemo(() => {
    const items = dashboard?.activity || [];
    if (!overviewModuleKey) return items.slice(0, 5);
    const matched = items.filter((item) => (item.module_type || "").toLowerCase() === overviewModuleKey.toLowerCase());
    return matched.slice(0, 5);
  }, [dashboard?.activity, overviewModuleKey]);

  return (
    <main className="content-area">
      <section className="dashboard-wrap">
        <div className="section-head">
          <h1>{activeCardConfig ? `${activeCardConfig.title} Overview` : "Dashboard"}</h1>
          <p className="muted">
            {activeCardConfig ? `Live overview of ${activeCardConfig.title} module.` : "Live module summary integrated with backend data."}
          </p>
        </div>
        {error && <p className="status error">{error}</p>}

        <div className="summary-grid">
          {(overviewCard ? [overviewCard] : cards).map((card) => (
            <article key={card.title} className="summary-card">
              <h3>{card.title}</h3>
              <p>Records: {card.records}</p>
              <p>Pending: {card.pending}</p>
              <p>Value: {money(card.amount)}</p>
            </article>
          ))}
        </div>

        <div className="dashboard-panels">
          <section className="panel-card dashboard-panel">
            <div className="section-head">
              <h2>Recent Activity</h2>
              <p className="muted">Auto-generated from module updates.</p>
            </div>
            <div className="activity-list">
              {visibleActivity.map((item, index) => (
                <article key={`${item.activity_time || "activity"}-${index}`} className="activity-item">
                  <strong>{item.action || "Record updated"}</strong>
                  <p>{item.module_type || "module"} - {item.title || "-"}</p>
                  <p>{item.activity_time ? new Date(item.activity_time).toLocaleString("en-GB") : "-"}</p>
                </article>
              ))}
              {!visibleActivity.length && <p className="muted">No recent activity.</p>}
            </div>
          </section>

          <section className="panel-card dashboard-panel">
            <div className="section-head">
              <h2>TB Validation Mock</h2>
              <p className="muted">{tb?.note || "Phase 3 structure for trial-balance validation."}</p>
            </div>
            <div className="tb-box">
              <p>Status: {tb?.status || "-"}</p>
              <p>Debit: {money(tb?.totals?.debit || 0)}</p>
              <p>Credit: {money(tb?.totals?.credit || 0)}</p>
              <p>Difference: {money(tb?.totals?.difference || 0)}</p>
            </div>
          </section>
        </div>
      </section>
    </main>
  );
}

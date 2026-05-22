import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { useSelectedCompanyId } from "../../components/traces/useSelectedCompanyId";
import {
  getIncomeTaxSessionStatus,
  loginIncomeTaxSession,
  logoutIncomeTaxSession,
  refreshIncomeTaxSession,
  type IncomeTaxWorkflowType,
} from "./api/incomeTaxApi";
import IncomeTaxStatusBadge from "./components/IncomeTaxStatusBadge";

type SessionCardKey = "deductor" | "taxpayer";

type SessionCardState = {
  portalUserId: string;
  portalPassword: string;
  loading: boolean;
  status: string;
  portalSessionTime: string;
  message: string;
  error: string;
  steps: string[];
};

type SessionCardConfig = {
  key: SessionCardKey;
  workflowType: IncomeTaxWorkflowType;
  title: string;
  description: string;
};

const SESSION_CARDS: SessionCardConfig[] = [
  {
    key: "deductor",
    workflowType: "deductor",
    title: "Deductor Login",
    description: "Start Income Tax portal session for Deductor workflow.",
  },
  {
    key: "taxpayer",
    workflowType: "tax_payer",
    title: "TAX Payers Login",
    description: "Start Income Tax portal session for TAX Payers workflow.",
  },
];

const POLLABLE_STATUSES = new Set(["starting", "logging_in", "waiting_for_user", "busy", "active"]);

function normalizeStatus(value: unknown) {
  const token = String(value || "").trim().toLowerCase();
  if (token === "running") return "busy";
  if (token === "active") return "active";
  if (token === "starting") return "starting";
  if (token === "logging_in") return "logging_in";
  if (token === "waiting_for_user") return "waiting_for_user";
  if (token === "busy") return "busy";
  if (token === "expired") return "expired";
  if (token === "failed") return "failed";
  if (token === "closing") return "closing";
  return "inactive";
}

function normalizeSessionTime(value: unknown) {
  const text = String(value || "").trim();
  const match = text.match(/(\d{1,2})\s*:\s*(\d{1,2})/);
  if (!match) return "";
  return `${String(match[1]).padStart(2, "0")}:${String(match[2]).padStart(2, "0")}`;
}

function resolveStatusMessage(status: string) {
  const token = normalizeStatus(status);
  if (token === "waiting_for_user") {
    return "Portal is waiting for manual CAPTCHA/OTP completion in visible browser.";
  }
  if (token === "busy") {
    return "Income Tax session is currently busy. Please wait for the running process to finish.";
  }
  if (token === "inactive" || token === "expired" || token === "failed") {
    return "Income Tax session is inactive. Please login to start an active portal session.";
  }
  if (token === "active") {
    return "Income Tax portal session is active.";
  }
  return "";
}

function initialState(): SessionCardState {
  return {
    portalUserId: "",
    portalPassword: "",
    loading: false,
    status: "inactive",
    portalSessionTime: "",
    message: resolveStatusMessage("inactive"),
    error: "",
    steps: [],
  };
}

function normalizeSteps(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => {
      if (typeof item === "string") return item.trim();
      if (item && typeof item === "object") {
        return String((item as any).step || (item as any).message || "").trim();
      }
      return "";
    })
    .filter(Boolean);
}

function SessionLoginCard({
  config,
  state,
  onChange,
  onRun,
}: {
  config: SessionCardConfig;
  state: SessionCardState;
  onChange: (patch: Partial<SessionCardState>) => void;
  onRun: () => void;
}) {
  return (
    <section className="bg-white border border-slate-200 rounded-2xl p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">{config.title}</h2>
          <p className="text-sm text-slate-500 mt-1">{config.description}</p>
        </div>
        <IncomeTaxStatusBadge status={state.status} sessionTime={state.portalSessionTime} />
      </div>

      <div className="mt-5 space-y-4">
        <label className="space-y-2 text-sm font-medium text-slate-700">
          <span>Portal User ID / PAN</span>
          <input
            type="text"
            value={state.portalUserId}
            onChange={(event) => onChange({ portalUserId: event.target.value })}
            placeholder="Enter portal user id or PAN"
            className="w-full h-11 rounded-lg border border-slate-300 px-3 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-400/50"
          />
        </label>
        <label className="space-y-2 text-sm font-medium text-slate-700">
          <span>Portal Password</span>
          <input
            type="password"
            value={state.portalPassword}
            onChange={(event) => onChange({ portalPassword: event.target.value })}
            placeholder="Enter portal password"
            className="w-full h-11 rounded-lg border border-slate-300 px-3 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-400/50"
          />
        </label>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={onRun}
          disabled={state.loading}
          className="h-10 px-4 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-60 inline-flex items-center gap-2"
        >
          {state.loading ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
          {state.loading ? "Checking Login..." : "Open Income Tax Login"}
        </button>
        <p className="text-xs text-slate-500">Credentials are used for active automation only.</p>
      </div>

      {state.message ? <p className="mt-3 text-sm text-emerald-700">{state.message}</p> : null}
      {state.error ? <p className="mt-3 text-sm text-rose-700">{state.error}</p> : null}
      {state.steps.length > 0 ? (
        <ul className="mt-3 space-y-1 text-xs text-slate-600 list-disc pl-5">
          {state.steps.map((step, index) => (
            <li key={`${config.key}-${index}`}>{step}</li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

export default function IncomeTaxSessionManagerPage() {
  const entityId = useSelectedCompanyId();
  const [syncLoading, setSyncLoading] = useState(false);
  const [states, setStates] = useState<Record<SessionCardKey, SessionCardState>>({
    deductor: initialState(),
    taxpayer: initialState(),
  });
  const statesRef = useRef(states);
  const syncSequenceRef = useRef<Record<SessionCardKey, number>>({
    deductor: 0,
    taxpayer: 0,
  });

  useEffect(() => {
    statesRef.current = states;
  }, [states]);

  function patchState(key: SessionCardKey, patch: Partial<SessionCardState>) {
    setStates((current) => ({
      ...current,
      [key]: {
        ...current[key],
        ...patch,
      },
    }));
  }

  async function syncSessionStatusForCard(config: SessionCardConfig) {
    const syncSequence = ++syncSequenceRef.current[config.key];
    if (!entityId) return;
    const data = await getIncomeTaxSessionStatus(entityId, config.workflowType);
    if (syncSequence !== syncSequenceRef.current[config.key]) return;
    const status = normalizeStatus((data as any)?.status || (data as any)?.session?.status || "inactive");
    const portalSessionTime = normalizeSessionTime((data as any)?.portalSessionTime || (data as any)?.session?.portalSessionTime);
    const message = String((data as any)?.message || "") || resolveStatusMessage(status);
    setStates((current) => ({
      ...current,
      [config.key]: {
        ...current[config.key],
        status,
        portalSessionTime,
        message: current[config.key].loading ? current[config.key].message : message,
        error: current[config.key].loading ? current[config.key].error : "",
      },
    }));
  }

  async function syncAllSessionStatuses() {
    if (!entityId) return;
    await Promise.all(SESSION_CARDS.map(async (config) => {
      try {
        await syncSessionStatusForCard(config);
      } catch {
        // Keep last known card state on transient failures.
      }
    }));
  }

  useEffect(() => {
    if (!entityId) return;
    let cancelled = false;

    const runSync = async (forceAll = false) => {
      if (cancelled) return;
      const targets = forceAll
        ? SESSION_CARDS
        : SESSION_CARDS.filter((config) => POLLABLE_STATUSES.has(
          normalizeStatus(statesRef.current[config.key]?.status),
        ));
      if (!targets.length) return;
      await Promise.all(targets.map(async (config) => {
        try {
          await syncSessionStatusForCard(config);
        } catch {
          // keep polling resilient
        }
      }));
    };

    void runSync(true);
    const timer = window.setInterval(() => void runSync(false), 4000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [entityId]);

  async function runLoginFlow(key: SessionCardKey) {
    const config = SESSION_CARDS.find((card) => card.key === key);
    if (!config) return;
    const current = statesRef.current[key];
    const portalUserId = current.portalUserId.trim();
    const portalPassword = current.portalPassword;

    if (!entityId) {
      patchState(key, { error: "Please select company and try again.", message: "" });
      return;
    }
    if (!portalUserId || !portalPassword) {
      patchState(key, { error: "Portal User ID and Password are required.", message: "" });
      return;
    }

    patchState(key, {
      loading: true,
      error: "",
      message: "",
      steps: [],
      status: "starting",
    });

    try {
      const data = await loginIncomeTaxSession({
        company_id: entityId,
        workflowType: config.workflowType,
        portalUserId,
        portalPassword,
      });
      const steps = normalizeSteps((data as any)?.steps);
      const dashboardReached = Boolean((data as any)?.dashboardReached);
      const apiStatus = normalizeStatus((data as any)?.status || "inactive");
      const status = dashboardReached ? "active" : apiStatus;
      const portalSessionTime = normalizeSessionTime((data as any)?.portalSessionTime || (data as any)?.session?.portalSessionTime);
      patchState(key, {
        status,
        portalSessionTime,
        message: String((data as any)?.message || resolveStatusMessage(status)),
        steps,
      });
      patchState(key, { portalPassword: "" });
      await syncSessionStatusForCard(config);
      window.dispatchEvent(new CustomEvent("income-tax-session-updated", {
        detail: { workflowType: config.workflowType },
      }));
    } catch (error: any) {
      const detail = error?.response?.data?.error || error?.response?.data?.detail || error?.message || "Income Tax login failed.";
      const code = String(error?.response?.data?.code || "").toUpperCase();
      const steps = normalizeSteps(error?.response?.data?.data?.steps);
      const status = code === "WAITING_FOR_USER"
        ? "waiting_for_user"
        : code === "SESSION_BUSY"
          ? "busy"
          : "failed";
      patchState(key, {
        status,
        portalSessionTime: status === "waiting_for_user" || status === "busy" ? statesRef.current[key].portalSessionTime : "",
        message: resolveStatusMessage(status),
        error: String(detail),
        steps,
      });
    } finally {
      patchState(key, { loading: false, portalPassword: "" });
    }
  }

  async function handleRefreshSession() {
    if (!entityId) return;
    setSyncLoading(true);
    try {
      await Promise.all(SESSION_CARDS.map((config) => (
        refreshIncomeTaxSession(entityId, config.workflowType).catch(() => null)
      )));
      await syncAllSessionStatuses();
      window.dispatchEvent(new CustomEvent("income-tax-session-updated"));
    } finally {
      setSyncLoading(false);
    }
  }

  async function handleLogoutSession() {
    if (!entityId) return;
    setSyncLoading(true);
    try {
      await Promise.all(SESSION_CARDS.map((config) => (
        logoutIncomeTaxSession(entityId, config.workflowType).catch(() => null)
      )));
      await syncAllSessionStatuses();
      window.dispatchEvent(new CustomEvent("income-tax-session-updated"));
    } finally {
      setSyncLoading(false);
    }
  }

  return (
    <section className="space-y-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-900">Income TAX Session Manager</h1>
          <p className="text-sm text-slate-500 mt-1">
            Manage Deductor and TAX Payers Income Tax sessions for the selected entity.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleRefreshSession()}
            disabled={syncLoading}
            className="h-9 px-3 rounded-lg border border-slate-300 text-slate-700 text-sm hover:bg-slate-50 disabled:opacity-60"
          >
            {syncLoading ? "Refreshing..." : "Refresh"}
          </button>
          <button
            type="button"
            onClick={() => void handleLogoutSession()}
            disabled={syncLoading}
            className="h-9 px-3 rounded-lg border border-rose-300 text-rose-700 text-sm hover:bg-rose-50 disabled:opacity-60"
          >
            Logout Session
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-start">
        {SESSION_CARDS.map((config) => (
          <SessionLoginCard
            key={config.key}
            config={config}
            state={states[config.key]}
            onChange={(patch) => patchState(config.key, patch)}
            onRun={() => void runLoginFlow(config.key)}
          />
        ))}
      </div>
    </section>
  );
}

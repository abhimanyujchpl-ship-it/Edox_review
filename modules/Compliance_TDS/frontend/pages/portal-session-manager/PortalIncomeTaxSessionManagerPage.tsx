import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { useSelectedCompanyId } from "../../../../../platform/frontend/src/modules/external-connectors/components/traces/useSelectedCompanyId";
import {
  getIncomeTaxSessionStatus,
  loginIncomeTaxSession,
  logoutIncomeTaxSession,
  refreshIncomeTaxSession,
} from "../../../../../platform/frontend/src/modules/external-connectors/pages/income-tax/api/incomeTaxApi";
import IncomeTaxStatusBadge from "../../../../../platform/frontend/src/modules/external-connectors/pages/income-tax/components/IncomeTaxStatusBadge";

type SessionState = {
  portalUserId: string;
  portalPassword: string;
  loading: boolean;
  status: string;
  portalSessionTime: string;
  message: string;
  error: string;
  steps: string[];
};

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

function initialState(): SessionState {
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

export default function PortalIncomeTaxSessionManagerPage() {
  const entityId = useSelectedCompanyId();
  const [syncLoading, setSyncLoading] = useState(false);
  const [state, setState] = useState<SessionState>(() => initialState());
  const stateRef = useRef(state);
  const syncSequenceRef = useRef(0);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  function patchState(patch: Partial<SessionState>) {
    setState((current) => ({ ...current, ...patch }));
  }

  async function syncSessionStatus() {
    const syncSequence = ++syncSequenceRef.current;
    if (!entityId) return;
    const data = await getIncomeTaxSessionStatus(entityId, "deductor");
    if (syncSequence !== syncSequenceRef.current) return;

    const status = normalizeStatus((data as any)?.status || (data as any)?.session?.status || "inactive");
    const portalSessionTime = normalizeSessionTime((data as any)?.portalSessionTime || (data as any)?.session?.portalSessionTime);
    const message = String((data as any)?.message || "") || resolveStatusMessage(status);

    setState((current) => ({
      ...current,
      status,
      portalSessionTime,
      message: current.loading ? current.message : message,
      error: current.loading ? current.error : "",
    }));
  }

  useEffect(() => {
    if (!entityId) return;
    let cancelled = false;

    const runSync = async (force = false) => {
      if (cancelled) return;
      if (!force && !POLLABLE_STATUSES.has(normalizeStatus(stateRef.current.status))) return;
      try {
        await syncSessionStatus();
      } catch {
        // keep polling resilient
      }
    };

    void runSync(true);
    const timer = window.setInterval(() => void runSync(false), 4000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [entityId]);

  async function runLoginFlow() {
    const portalUserId = stateRef.current.portalUserId.trim();
    const portalPassword = stateRef.current.portalPassword;

    if (!entityId) {
      patchState({ error: "Please select company and try again.", message: "" });
      return;
    }
    if (!portalUserId || !portalPassword) {
      patchState({ error: "Portal User ID and Password are required.", message: "" });
      return;
    }

    patchState({
      loading: true,
      error: "",
      message: "",
      steps: [],
      status: "starting",
    });

    try {
      const data = await loginIncomeTaxSession({
        company_id: entityId,
        workflowType: "deductor",
        portalUserId,
        portalPassword,
      });
      const steps = normalizeSteps((data as any)?.steps);
      const dashboardReached = Boolean((data as any)?.dashboardReached);
      const apiStatus = normalizeStatus((data as any)?.status || "inactive");
      const status = dashboardReached ? "active" : apiStatus;
      const portalSessionTime = normalizeSessionTime((data as any)?.portalSessionTime || (data as any)?.session?.portalSessionTime);

      patchState({
        status,
        portalSessionTime,
        message: String((data as any)?.message || resolveStatusMessage(status)),
        steps,
      });
      patchState({ portalPassword: "" });
      await syncSessionStatus();
      window.dispatchEvent(new CustomEvent("income-tax-session-updated", {
        detail: { workflowType: "deductor" },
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
      patchState({
        status,
        portalSessionTime: status === "waiting_for_user" || status === "busy" ? stateRef.current.portalSessionTime : "",
        message: resolveStatusMessage(status),
        error: String(detail),
        steps,
      });
    } finally {
      patchState({ loading: false, portalPassword: "" });
    }
  }

  async function handleRefreshSession() {
    if (!entityId) return;
    setSyncLoading(true);
    try {
      await refreshIncomeTaxSession(entityId, "deductor").catch(() => null);
      await syncSessionStatus();
      window.dispatchEvent(new CustomEvent("income-tax-session-updated", {
        detail: { workflowType: "deductor" },
      }));
    } finally {
      setSyncLoading(false);
    }
  }

  async function handleLogoutSession() {
    if (!entityId) return;
    setSyncLoading(true);
    try {
      await logoutIncomeTaxSession(entityId, "deductor").catch(() => null);
      await syncSessionStatus();
      window.dispatchEvent(new CustomEvent("income-tax-session-updated", {
        detail: { workflowType: "deductor" },
      }));
    } finally {
      setSyncLoading(false);
    }
  }

  return (
    <section className="space-y-5 max-w-[980px]">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-900">Income TAX Session Manager</h1>
          <p className="text-sm text-slate-500 mt-1">
            Manage Deductor Income Tax session for the selected entity.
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

      <section className="bg-white border border-slate-200 rounded-2xl p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Deductor Login</h2>
            <p className="text-sm text-slate-500 mt-1">Start Income Tax portal session for Deductor workflow.</p>
          </div>
          <IncomeTaxStatusBadge status={state.status} sessionTime={state.portalSessionTime} />
        </div>

        <div className="mt-5 space-y-4">
          <label className="space-y-2 text-sm font-medium text-slate-700">
            <span>Portal User ID / PAN</span>
            <input
              type="text"
              value={state.portalUserId}
              onChange={(event) => patchState({ portalUserId: event.target.value })}
              placeholder="Enter portal user id or PAN"
              className="w-full h-11 rounded-lg border border-slate-300 px-3 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-400/50"
            />
          </label>
          <label className="space-y-2 text-sm font-medium text-slate-700">
            <span>Portal Password</span>
            <input
              type="password"
              value={state.portalPassword}
              onChange={(event) => patchState({ portalPassword: event.target.value })}
              placeholder="Enter portal password"
              className="w-full h-11 rounded-lg border border-slate-300 px-3 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-400/50"
            />
          </label>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => void runLoginFlow()}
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
              <li key={`deductor-step-${index}`}>{step}</li>
            ))}
          </ul>
        ) : null}
      </section>
    </section>
  );
}

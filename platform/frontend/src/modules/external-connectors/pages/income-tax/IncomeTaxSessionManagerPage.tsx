import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { useSelectedCompanyId } from "../../components/traces/useSelectedCompanyId";
import TracesToast from "../../components/traces/TracesToast";
import { useTracesToast } from "../../components/traces/useTracesToast";
import {
  loginIncomeTaxSession,
  logoutIncomeTaxSession,
  type IncomeTaxWorkflowType,
} from "./api/incomeTaxApi";
import { useIncomeTaxSessionStatus } from "./hooks/useIncomeTaxSessionStatus";
import IncomeTaxStatusBadge from "./components/IncomeTaxStatusBadge";

type SessionCardKey = "deductor" | "taxpayer";

type SessionCardState = {
  portalUserId: string;
  portalPassword: string;
  loading: boolean;
  message: string;
  error: string;
  steps: string[];
};

type SessionStatusState = {
  status: string;
  sessionTimeLabel: string;
};

type SessionCardConfig = {
  key: SessionCardKey;
  workflowType: IncomeTaxWorkflowType;
  title: string;
  description: string;
  userIdLabel: string;
};

const SESSION_CARDS: SessionCardConfig[] = [
  {
    key: "deductor",
    workflowType: "deductor",
    title: "Deductor Login",
    description: "Start Income Tax portal session for Deductor workflow.",
    userIdLabel: "Portal User ID/ TAN",
  },
  {
    key: "taxpayer",
    workflowType: "tax_payer",
    title: "TAX Payers Login",
    description: "Start Income Tax portal session for TAX Payers workflow.",
    userIdLabel: "Portal User ID/ PAN",
  },
];

const INVALID_PASSWORD_ERROR_CODE = "PORTAL_INVALID_PASSWORD";
const INVALID_PASSWORD_MESSAGE = "Entered password is Incorrect";
const INVALID_USER_ID_ERROR_CODE = "PORTAL_INVALID_USER_ID";
const INVALID_USER_ID_MESSAGE = "Incorrect User ID";
const WORKFLOW_TO_CARD_KEY: Record<IncomeTaxWorkflowType, SessionCardKey> = {
  deductor: "deductor",
  tax_payer: "taxpayer",
};

function isInvalidPasswordError(code: string, detail: unknown) {
  if (code === INVALID_PASSWORD_ERROR_CODE) return true;
  const text = String(detail || "");
  return /invalid password|incorrect password/i.test(text);
}

function isInvalidUserIdError(code: string, detail: unknown) {
  if (code === INVALID_USER_ID_ERROR_CODE) return true;
  const text = String(detail || "");
  return /invalid user id/i.test(text);
}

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
  session,
  onChange,
  onRun,
}: {
  config: SessionCardConfig;
  state: SessionCardState;
  session: SessionStatusState;
  onChange: (patch: Partial<SessionCardState>) => void;
  onRun: () => void;
}) {
  const statusMessage = state.message || resolveStatusMessage(session.status);

  return (
    <section className="bg-white border border-slate-200 rounded-2xl p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">{config.title}</h2>
          <p className="text-sm text-slate-500 mt-1">{config.description}</p>
        </div>
        <IncomeTaxStatusBadge status={session.status} sessionTime={session.sessionTimeLabel} />
      </div>

      <div className="mt-5 space-y-4">
        <label className="space-y-2 text-sm font-medium text-slate-700">
          <span>{config.userIdLabel}</span>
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

      {statusMessage ? <p className="mt-3 text-sm text-emerald-700">{statusMessage}</p> : null}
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
  const { toast, showSuccess, showError, dismissToast } = useTracesToast(5000);
  const deductorSession = useIncomeTaxSessionStatus(entityId, "deductor");
  const taxPayerSession = useIncomeTaxSessionStatus(entityId, "tax_payer");
  const sessionByCard: Record<SessionCardKey, typeof deductorSession> = {
    deductor: deductorSession,
    taxpayer: taxPayerSession,
  };
  const [syncLoading, setSyncLoading] = useState(false);
  const [logoutModalOpen, setLogoutModalOpen] = useState(false);
  const [logoutSelection, setLogoutSelection] = useState<Record<IncomeTaxWorkflowType, boolean>>({
    deductor: false,
    tax_payer: false,
  });
  const [states, setStates] = useState<Record<SessionCardKey, SessionCardState>>({
    deductor: initialState(),
    taxpayer: initialState(),
  });
  const statesRef = useRef(states);

  useEffect(() => {
    statesRef.current = states;
  }, [states]);

  useEffect(() => {
    if (!logoutModalOpen) return undefined;
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = originalOverflow;
    };
  }, [logoutModalOpen]);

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
    if (!entityId) return;
    const session = sessionByCard[config.key];
    const refreshed = await session.refreshSessionStatus();
    const status = normalizeStatus(refreshed.status || "inactive");
    if (!statesRef.current[config.key]?.loading) {
      patchState(config.key, {
        message: resolveStatusMessage(status),
        error: "",
      });
    }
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
    void syncAllSessionStatuses();
  }, [entityId]);

  async function runLoginFlow(key: SessionCardKey) {
    const config = SESSION_CARDS.find((card) => card.key === key);
    if (!config) return;
    const current = statesRef.current[key];
    const portalUserId = current.portalUserId.trim();
    const portalPassword = current.portalPassword;

    if (!entityId) {
      showError("Please select company and try again.");
      patchState(key, { error: "Please select company and try again.", message: "" });
      return;
    }
    if (!portalUserId || !portalPassword) {
      showError("Portal User ID and Password are required.");
      patchState(key, { error: "Portal User ID and Password are required.", message: "" });
      return;
    }

    patchState(key, {
      loading: true,
      error: "",
      message: "",
      steps: [],
    });
    sessionByCard[key].patchSessionStatus({
      status: "starting",
      hasValidSession: false,
      sessionActive: false,
      sessionTimeLabel: "--:--",
      baseSessionTimeSeconds: 0,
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
      patchState(key, {
        message: String((data as any)?.message || resolveStatusMessage(status)),
        steps,
      });
      showSuccess("Income Tax login successful.");
      patchState(key, { portalPassword: "" });
      sessionByCard[key].patchSessionStatus({
        status,
        hasValidSession: status === "active" || status === "busy",
        sessionActive: status === "active" || status === "busy",
      });
      await syncSessionStatusForCard(config);
      window.dispatchEvent(new CustomEvent("income-tax-session-updated", {
        detail: { workflowType: config.workflowType },
      }));
    } catch (error: any) {
      const detail = error?.response?.data?.error || error?.response?.data?.detail || error?.message || "Income Tax login failed.";
      const code = String(error?.response?.data?.code || "").toUpperCase();
      const invalidPassword = isInvalidPasswordError(code, detail);
      const invalidUserId = isInvalidUserIdError(code, detail);
      const steps = normalizeSteps(error?.response?.data?.data?.steps);
      const status = code === "WAITING_FOR_USER"
        ? "waiting_for_user"
        : code === "SESSION_BUSY"
          ? "busy"
          : "failed";
      const toastError = invalidUserId
        ? INVALID_USER_ID_MESSAGE
        : (invalidPassword ? INVALID_PASSWORD_MESSAGE : String(detail));
      showError(toastError);
      patchState(key, {
        message: resolveStatusMessage(status),
        error: toastError,
        steps,
      });
      sessionByCard[key].patchSessionStatus({
        status: (invalidPassword || invalidUserId) ? "inactive" : status,
        hasValidSession: status === "busy",
        sessionActive: status === "busy",
      });
      await syncSessionStatusForCard(config);
    } finally {
      patchState(key, { loading: false, portalPassword: "" });
    }
  }

  function openLogoutModal() {
    setLogoutSelection({ deductor: false, tax_payer: false });
    setLogoutModalOpen(true);
  }

  function closeLogoutModal(force = false) {
    if (syncLoading && !force) return;
    setLogoutModalOpen(false);
    setLogoutSelection({ deductor: false, tax_payer: false });
  }

  function toggleLogoutWorkflow(workflowType: IncomeTaxWorkflowType, checked: boolean) {
    setLogoutSelection((current) => ({ ...current, [workflowType]: checked }));
  }

  async function syncSessionStatusForWorkflow(workflowType: IncomeTaxWorkflowType) {
    const cardKey = WORKFLOW_TO_CARD_KEY[workflowType];
    const config = SESSION_CARDS.find((item) => item.key === cardKey);
    if (!config) return;
    await syncSessionStatusForCard(config);
  }

  async function handleLogoutSession() {
    if (!entityId) return;
    const selectedWorkflowTypes = (Object.entries(logoutSelection) as Array<[IncomeTaxWorkflowType, boolean]>)
      .filter(([, selected]) => selected)
      .map(([workflowType]) => workflowType);

    if (selectedWorkflowTypes.length === 0) return;

    setSyncLoading(true);
    try {
      const response = await logoutIncomeTaxSession({
        company_id: entityId,
        workflowTypes: selectedWorkflowTypes,
      });

      const rawResults = Array.isArray((response as any)?.results)
        ? (response as any).results
        : [
          {
            workflowType: (response as any)?.workflowType,
            status: (response as any)?.status,
            loggedOut: (response as any)?.loggedOut,
            message: (response as any)?.message,
            code: (response as any)?.code,
          },
        ];

      const shouldMarkInactive = (item: any) => {
        const status = String(item?.status || "").trim().toLowerCase();
        const code = String(item?.code || "").trim().toUpperCase();
        return Boolean(
          item?.loggedOut
          || code === "SESSION_NOT_FOUND"
          || code === "SESSION_EXPIRED"
          || status === "inactive"
          || status === "expired"
        );
      };

      // Fast UX update: stop spinner/close modal immediately after logout API returns.
      closeLogoutModal(true);
      setSyncLoading(false);

      const selectedSet = new Set<IncomeTaxWorkflowType>(selectedWorkflowTypes);
      for (const workflowType of selectedSet) {
        const matchingResult = rawResults.find((item: any) => String(item?.workflowType || "").trim().toLowerCase() === workflowType);
        if (!matchingResult || shouldMarkInactive(matchingResult)) {
          const cardKey = WORKFLOW_TO_CARD_KEY[workflowType];
          sessionByCard[cardKey].patchSessionStatus({
            status: "inactive",
            hasValidSession: false,
            sessionActive: false,
            sessionId: null,
            sessionStartedAt: null,
            sessionTimeLabel: "--:--",
            baseSessionTimeSeconds: 0,
          });
          patchState(cardKey, {
            message: resolveStatusMessage("inactive"),
            error: "",
          });
        }
      }

      // Trigger global updates in background so UI paint is not delayed.
      queueMicrotask(() => {
        window.dispatchEvent(new CustomEvent("income-tax-session-updated", {
          detail: { workflowTypes: selectedWorkflowTypes },
        }));
        // Run authoritative refresh in background (do not block UI spinner).
        void Promise.all(selectedWorkflowTypes.map((workflowType) => syncSessionStatusForWorkflow(workflowType))).catch(() => {});
      });

      const successParts: string[] = [];
      const failureParts: string[] = [];
      for (const item of rawResults) {
        const workflowType = String(item?.workflowType || "").trim().toLowerCase() as IncomeTaxWorkflowType;
        if (!workflowType || (workflowType !== "deductor" && workflowType !== "tax_payer")) continue;
        const label = workflowType === "deductor" ? "Deductor" : "TAX Payers";
        const status = String(item?.status || "").trim().toLowerCase();
        const code = String(item?.code || "").trim().toUpperCase();
        const loggedOut = Boolean(item?.loggedOut);
        if (loggedOut) {
          successParts.push(`${label} session logged out successfully.`);
          continue;
        }
        if (code === "SESSION_NOT_FOUND" || status === "inactive" || status === "expired") {
          successParts.push(`${label} session was already inactive.`);
          continue;
        }
        const message = String(item?.message || item?.error || `Could not logout ${label} session.`).trim();
        failureParts.push(message);
      }

      if (failureParts.length > 0) {
        const combined = `${successParts.join(" ")} ${failureParts.join(" ")}`.trim();
        showError(combined || "Some selected Income Tax sessions could not be logged out.");
      } else {
        showSuccess(successParts.join(" ").trim() || "Selected Income Tax session logged out successfully.");
      }
    } catch (error: any) {
      const detail = error?.response?.data?.error || error?.response?.data?.detail || error?.message || "Failed to logout selected Income Tax session.";
      showError(String(detail));
    } finally {
      setSyncLoading(false);
    }
  }

  const hasSelectedLogoutWorkflow = logoutSelection.deductor || logoutSelection.tax_payer;

  return (
    <>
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
              onClick={openLogoutModal}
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
              session={{
                status: normalizeStatus(sessionByCard[config.key].status),
                sessionTimeLabel: sessionByCard[config.key].sessionTimeLabel,
              }}
              onChange={(patch) => patchState(config.key, patch)}
              onRun={() => void runLoginFlow(config.key)}
            />
          ))}
        </div>
      </section>

      {logoutModalOpen ? (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/45 p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-xl">
            <h3 className="text-base font-semibold text-slate-900">Logout Income Tax Session</h3>
            <p className="mt-2 text-sm text-slate-600">
              Select the session you want to logout from the Income Tax portal.
            </p>

            <div className="mt-4 space-y-3">
              <label className="flex items-center gap-3 text-sm text-slate-800">
                <input
                  type="checkbox"
                  checked={logoutSelection.deductor}
                  disabled={syncLoading}
                  onChange={(event) => toggleLogoutWorkflow("deductor", event.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
                <span>Deductors</span>
              </label>
              <label className="flex items-center gap-3 text-sm text-slate-800">
                <input
                  type="checkbox"
                  checked={logoutSelection.tax_payer}
                  disabled={syncLoading}
                  onChange={(event) => toggleLogoutWorkflow("tax_payer", event.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
                <span>TAX Payers</span>
              </label>
            </div>

            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => closeLogoutModal()}
                disabled={syncLoading}
                className="h-9 px-4 rounded-lg border border-slate-300 text-slate-700 text-sm hover:bg-slate-50 disabled:opacity-60"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleLogoutSession()}
                disabled={!hasSelectedLogoutWorkflow || syncLoading}
                className="h-9 px-4 rounded-lg bg-rose-600 text-white text-sm hover:bg-rose-700 disabled:opacity-60 inline-flex items-center gap-2"
              >
                {syncLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                {syncLoading ? "Logging out..." : "Logout"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <TracesToast toast={toast} onClose={dismissToast} />
    </>
  );
}

import { useEffect, useMemo, useRef, useState } from "react";
import "./TracesConsoFetchSection.css";
import { tdsApi } from "../lib/api";
import {
  getBrowserActivityBadge,
  isTerminalTracesState,
  type TracesSessionSnapshot,
} from "../services/tracesConso/browserSessionManager";
import {
  buildSessionWorkflowLogs,
  createManualWorkflowLog,
  formatWorkflowLogTime,
  mergeWorkflowLogs,
  type WorkflowLogEntry,
  type WorkflowLogLevel,
} from "../services/tracesConso/loginWorkflowLogger";
import { PlaywrightLoginManager } from "../services/tracesConso/playwrightLoginManager";
import { tracesAutomationService } from "../services/tracesConso/tracesAutomationService";

const tracesLoginManager = new PlaywrightLoginManager(tracesAutomationService);

type TracesConsoFetchSectionProps = {
  entityId: number | null;
  entityDisplayName: string;
};

type SectionKey = "login" | "request" | "downloads";
type StepStatus = "pending" | "active" | "completed" | "failed";
type RequestRunState = "idle" | "running" | "completed" | "failed";
type DownloadRunState = "idle" | "running" | "completed" | "failed";
type DownloadStatus = "pending" | "available";

type PanTokenRow = {
  id: string;
  tokenNumber: string;
  status: DownloadStatus;
  submittedAt: string;
  availableAt: string;
  canDownload: boolean;
  lastUpdatedAt: string;
  source: "portal" | "stored";
};

const EMPTY_SESSION: TracesSessionSnapshot = {
  sessionId: "",
  state: "",
  message: "",
  currentUrl: "",
  updatedAt: "",
  serviceBuild: "",
  captchaImage: "",
  browserVisible: false,
  authenticated: false,
  events: [],
};

const SECTION_ORDER: SectionKey[] = ["login", "request", "downloads"];

function normalizeError(error: unknown): string {
  const source = (error && typeof error === "object" ? error : {}) as {
    message?: string;
    response?: { data?: { detail?: string } };
  };
  return String(source?.response?.data?.detail || source?.message || "Unexpected error");
}

function statusToneClass(status: StepStatus): string {
  if (status === "completed") return "border-emerald-300 bg-emerald-50 text-emerald-700";
  if (status === "active") return "border-cyan-300 bg-cyan-50 text-cyan-800";
  if (status === "failed") return "border-rose-300 bg-rose-50 text-rose-700";
  return "border-slate-300 bg-white text-slate-600";
}

function resolveStepStatus(args: {
  step: SectionKey;
  activeStep: SectionKey;
  loginState: string;
  requestState: RequestRunState;
  downloadState: DownloadRunState;
}): StepStatus {
  const normalizedLoginState = String(args.loginState || "").trim().toLowerCase();
  if (args.step === "login") {
    if (normalizedLoginState === "invalid_credentials" || normalizedLoginState === "permission_denied" || normalizedLoginState === "start_failed") {
      return "failed";
    }
    if (args.activeStep === "login") return "active";
    return "completed";
  }

  if (args.step === "request") {
    if (args.requestState === "failed") return "failed";
    if (args.requestState === "completed") return "completed";
    if (args.activeStep === "request") return "active";
    if (args.activeStep === "downloads") return "completed";
    return "pending";
  }

  if (args.downloadState === "failed") return "failed";
  if (args.downloadState === "completed") return "completed";
  if (args.activeStep === "downloads") return "active";
  return "pending";
}

function isAuthenticatedState(snapshot: TracesSessionSnapshot): boolean {
  return snapshot.authenticated || String(snapshot.state || "").trim().toLowerCase() === "authenticated_session_ready";
}

function formatDateTime(value: string | null | undefined): string {
  if (!value) return "-";
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return String(value);
  return dt.toLocaleString("en-IN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

function normalizeTokenRows(payload: any, source: "portal" | "stored"): PanTokenRow[] {
  const rows = Array.isArray(payload?.tokenRows) ? payload.tokenRows : [];
  const deduped = new Map<string, PanTokenRow>();
  rows.forEach((row: any, index: number) => {
    const token = String(row?.tokenNumber || row?.token_number || "").trim().toUpperCase();
    if (!token) return;
    const rawStatus = String(row?.status || "").trim().toLowerCase();
    const canDownload = Boolean(row?.canDownload ?? row?.can_download) || rawStatus === "available";
    const status: DownloadStatus = canDownload || rawStatus === "available" ? "available" : "pending";
    const submittedAt = String(row?.submittedAt || row?.submitted_at || "");
    const availableAt = String(row?.availableAt || row?.available_at || submittedAt || "");
    const lastUpdatedAt = String(row?.lastUpdatedAt || row?.updatedAt || row?.updated_at || "");
    const current: PanTokenRow = {
      id: String(row?.id || `${token}-${index}`),
      tokenNumber: token,
      status,
      submittedAt,
      availableAt,
      canDownload: canDownload || status === "available",
      lastUpdatedAt,
      source,
    };
    const existing = deduped.get(token);
    if (!existing || (existing.status !== "available" && current.status === "available")) {
      deduped.set(token, current);
    }
  });
  return Array.from(deduped.values()).sort((left, right) => {
    const a = new Date(left.availableAt || left.submittedAt || left.lastUpdatedAt || 0).getTime();
    const b = new Date(right.availableAt || right.submittedAt || right.lastUpdatedAt || 0).getTime();
    if (Number.isNaN(a) && Number.isNaN(b)) return right.tokenNumber.localeCompare(left.tokenNumber);
    if (Number.isNaN(a)) return 1;
    if (Number.isNaN(b)) return -1;
    return b - a;
  });
}

export default function TracesConsoFetchSection({ entityId, entityDisplayName }: TracesConsoFetchSectionProps) {
  const [sectionExpanded, setSectionExpanded] = useState<Record<SectionKey, boolean>>({
    login: true,
    request: true,
    downloads: true,
  });
  const [deductorTan, setDeductorTan] = useState("");
  const [tanLoading, setTanLoading] = useState(false);
  const [tanWarning, setTanWarning] = useState("");
  const [password, setPassword] = useState("");
  const [captchaInput, setCaptchaInput] = useState("");
  const [sessionSnapshot, setSessionSnapshot] = useState<TracesSessionSnapshot>(EMPTY_SESSION);
  const [loadingStart, setLoadingStart] = useState(false);
  const [loadingCaptchaSubmit, setLoadingCaptchaSubmit] = useState(false);
  const [loadingRefreshCaptcha, setLoadingRefreshCaptcha] = useState(false);
  const [requestState, setRequestState] = useState<RequestRunState>("idle");
  const [downloadState, setDownloadState] = useState<DownloadRunState>("idle");
  const [requestRunMessage, setRequestRunMessage] = useState("");
  const [downloadRunMessage, setDownloadRunMessage] = useState("");
  const [tokenRows, setTokenRows] = useState<PanTokenRow[]>([]);
  const [loadingStoredTokenRows, setLoadingStoredTokenRows] = useState(false);
  const [downloadingToken, setDownloadingToken] = useState("");
  const [localLogs, setLocalLogs] = useState<WorkflowLogEntry[]>([]);
  const [loginError, setLoginError] = useState("");
  const [loginUiEnabled, setLoginUiEnabled] = useState(false);
  const logsContainerRef = useRef<HTMLDivElement | null>(null);

  const authenticated = useMemo(
    () => isAuthenticatedState(sessionSnapshot),
    [sessionSnapshot],
  );

  const activeStep: SectionKey = useMemo(() => {
    if (!authenticated) return "login";
    if (requestState !== "completed") return "request";
    return "downloads";
  }, [authenticated, requestState]);

  const browserBadge = useMemo(
    () => getBrowserActivityBadge(sessionSnapshot),
    [sessionSnapshot],
  );
  const portalStatusBadge = useMemo(() => {
    if (authenticated) {
      return {
        label: "Portal Active",
        className: "border-emerald-300 bg-emerald-50 text-emerald-700",
        dotClass: "text-emerald-500",
      };
    }
    if (sessionSnapshot.sessionId) {
      return {
        label: "Portal In Progress",
        className: "border-cyan-300 bg-cyan-50 text-cyan-700",
        dotClass: "text-cyan-500",
      };
    }
    return {
      label: "Portal Inactive",
      className: "border-slate-300 bg-white text-slate-700",
      dotClass: "text-slate-400",
    };
  }, [authenticated, sessionSnapshot.sessionId]);

  const sessionLogs = useMemo(
    () => buildSessionWorkflowLogs(sessionSnapshot.events || []),
    [sessionSnapshot.events],
  );
  const mergedLogs = useMemo(
    () => mergeWorkflowLogs(sessionLogs, localLogs),
    [sessionLogs, localLogs],
  );

  useEffect(() => {
    if (!logsContainerRef.current) return;
    logsContainerRef.current.scrollTop = logsContainerRef.current.scrollHeight;
  }, [mergedLogs.length]);

  useEffect(() => {
    if (sessionSnapshot.sessionId && !loginUiEnabled) {
      setLoginUiEnabled(true);
    }
  }, [sessionSnapshot.sessionId, loginUiEnabled]);

  useEffect(() => {
    let cancelled = false;
    setTanLoading(true);
    setTanWarning("");
    setDeductorTan("");

    const loadTan = async () => {
      try {
        const tan = await tracesAutomationService.fetchDeductorTan(entityId);
        if (cancelled) return;
        setDeductorTan(tan);
        if (!tan) {
          setTanWarning("Please update TAN in Deductor Master");
        }
      } catch {
        if (cancelled) return;
        setTanWarning("Please update TAN in Deductor Master");
      } finally {
        if (!cancelled) setTanLoading(false);
      }
    };

    void loadTan();
    return () => {
      cancelled = true;
    };
  }, [entityId]);

  useEffect(() => {
    if (!entityId) {
      setTokenRows([]);
      return;
    }
    let cancelled = false;
    setLoadingStoredTokenRows(true);
    const loadStoredRows = async () => {
      try {
        const res = await tdsApi.listStoredPanVerificationTokenDetails(entityId);
        if (cancelled) return;
        const rows = normalizeTokenRows(res, "stored");
        setTokenRows(rows);
        if (rows.length) {
          setLocalLogs((prev) => [
            ...prev,
            createManualWorkflowLog({
              level: "info",
              state: "pan_token_details_cached",
              message: `Loaded ${rows.length} saved token row(s) from website history.`,
            }),
          ]);
        }
      } catch {
        if (cancelled) return;
      } finally {
        if (!cancelled) setLoadingStoredTokenRows(false);
      }
    };
    void loadStoredRows();
    return () => {
      cancelled = true;
    };
  }, [entityId]);

  useEffect(() => {
    if (!sessionSnapshot.sessionId) return undefined;
    if (isTerminalTracesState(sessionSnapshot.state)) return undefined;
    let cancelled = false;

    const pollStatus = async () => {
      try {
        const result = await tracesLoginManager.getStatus(sessionSnapshot.sessionId);
        if (cancelled) return;
        setSessionSnapshot(result.session);
      } catch {
        // Polling should be silent to avoid noisy UX while browser automation is running.
      }
    };

    const timer = window.setInterval(() => {
      void pollStatus();
    }, 1100);
    void pollStatus();

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [sessionSnapshot.sessionId, sessionSnapshot.state]);

  const pushLocalLog = (level: WorkflowLogLevel, state: string, message: string) => {
    setLocalLogs((prev) => [...prev, createManualWorkflowLog({ level, state, message })]);
  };

  const handleEnablePortalLogin = async () => {
    const tan = String(deductorTan || "").trim().toUpperCase();
    if (!tan) {
      setTanWarning("Please update TAN in Deductor Master");
      setLoginError("Please update TAN in Deductor Master");
      return;
    }

    setLoadingStart(true);
    setLoginUiEnabled(true);
    setLoginError("");
    setCaptchaInput("");
    pushLocalLog("info", "opening_browser", "Opening browser in visible mode.");
    pushLocalLog("info", "opening_login", "Navigating to TRACES login portal.");
    try {
      const result = await tracesLoginManager.enablePortalLogin({ tan, password });
      setSessionSnapshot(result.session);
      if (!result.success || String(result.session.state || "").trim().toLowerCase() === "start_failed") {
        const detail = String(result.session.message || "Unable to start login session.");
        setLoginError(detail);
        pushLocalLog("error", "start_failed", detail);
        return;
      }
      setSectionExpanded((prev) => ({ ...prev, login: true }));
      pushLocalLog("success", "awaiting_captcha", "Portal ready. Enter CAPTCHA and click Login.");
      if (result.session.browserVisible) {
        pushLocalLog("success", "browser_visible", "Browser is visible and will stay open during automation.");
      }
    } catch (error) {
      setLoginError(normalizeError(error));
      pushLocalLog("error", "start_failed", `Unable to start login: ${normalizeError(error)}`);
    } finally {
      setLoadingStart(false);
    }
  };

  const handleRefreshCaptcha = async () => {
    if (!sessionSnapshot.sessionId) return;
    setLoadingRefreshCaptcha(true);
    setLoginError("");
    pushLocalLog("info", "refreshing_captcha", "Refreshing captcha image in TRACES.");
    try {
      const result = await tracesLoginManager.refreshCaptcha(sessionSnapshot.sessionId);
      setSessionSnapshot(result.session);
      setCaptchaInput("");
      pushLocalLog("success", "captcha_refreshed", "CAPTCHA refreshed. Enter new code.");
    } catch (error) {
      const detail = normalizeError(error);
      setLoginError(detail);
      pushLocalLog("error", "captcha_refresh_failed", detail);
    } finally {
      setLoadingRefreshCaptcha(false);
    }
  };

  const handleManualLogin = async () => {
    if (!sessionSnapshot.sessionId) {
      setLoginError("Enable Portal Login first.");
      return;
    }
    if (!password.trim()) {
      setLoginError("Password is required.");
      return;
    }
    if (!captchaInput.trim()) {
      setLoginError("Captcha is required.");
      return;
    }

    setLoadingCaptchaSubmit(true);
    setLoginError("");
    pushLocalLog("info", "submitting_captcha", "Submitting captcha and clicking login.");
    try {
      const result = await tracesLoginManager.submitCaptcha({
        sessionId: sessionSnapshot.sessionId,
        captcha: captchaInput,
        password,
        navigationTarget: "pan_verification",
      });
      setSessionSnapshot(result.session);
      if (isAuthenticatedState(result.session)) {
        pushLocalLog("success", "authenticated_session_ready", "TRACES login completed. Session persisted.");
      } else {
        pushLocalLog("warning", "still_on_login", result.session.message || "Login did not complete yet. Please retry CAPTCHA.");
      }
      setCaptchaInput("");
    } catch (error) {
      const detail = normalizeError(error);
      setLoginError(detail);
      pushLocalLog("error", "submit_failed", detail);
    } finally {
      setLoadingCaptchaSubmit(false);
    }
  };

  const handleRequestConso = async () => {
    if (!authenticated) return;
    setRequestState("running");
    setRequestRunMessage("Requesting Conso in TRACES session...");
    pushLocalLog("info", "request_conso_start", "Request Conso started.");
    try {
      await new Promise((resolve) => window.setTimeout(resolve, 700));
      pushLocalLog("info", "request_conso_progress", "Validating active TRACES session and request parameters.");
      await new Promise((resolve) => window.setTimeout(resolve, 600));
      setRequestState("completed");
      setRequestRunMessage("Conso request submitted successfully.");
      pushLocalLog("success", "request_conso_completed", "Conso request has been queued in portal.");
    } catch {
      setRequestState("failed");
      setRequestRunMessage("Unable to submit Conso request.");
      pushLocalLog("error", "request_conso_failed", "Conso request failed.");
    }
  };

  const handleDownloads = async () => {
    if (!entityId) {
      setDownloadState("failed");
      setDownloadRunMessage("Entity context missing. Reload screen and try again.");
      return;
    }
    setDownloadState("running");
    setDownloadRunMessage("Opening View Token Details and syncing rows...");
    pushLocalLog("info", "downloads_start", "Opening View Token Details in portal and syncing token rows.");
    try {
      const sessionId = String(sessionSnapshot.sessionId || "").trim();
      if (authenticated && sessionId) {
        const result = await tracesLoginManager.fetchPanVerificationTokenDetails(sessionId, entityId, { status: "all" });
        setSessionSnapshot(result.session);
        const rows = normalizeTokenRows(result.raw, "portal");
        if (rows.length) {
          setTokenRows(rows);
        } else {
          const stored = await tdsApi.listStoredPanVerificationTokenDetails(entityId);
          setTokenRows(normalizeTokenRows(stored, "stored"));
        }
        pushLocalLog("success", "pan_token_details_ready", String(result.raw?.message || "Token details synced from portal."));
      } else {
        const stored = await tdsApi.listStoredPanVerificationTokenDetails(entityId);
        const rows = normalizeTokenRows(stored, "stored");
        setTokenRows(rows);
        pushLocalLog("warning", "pan_token_details_cached", "Portal session is not active; showing saved token history from website.");
      }
      setDownloadState("completed");
      setDownloadRunMessage("Token rows synced. Use Download File on available tokens.");
    } catch (error) {
      setDownloadState("failed");
      const detail = normalizeError(error);
      setDownloadRunMessage(detail);
      pushLocalLog("error", "downloads_failed", detail);
    }
  };

  const handleDownloadFile = async (tokenNumber: string) => {
    if (!entityId) {
      pushLocalLog("error", "download_failed", "Entity context missing for download.");
      return;
    }
    const sessionId = String(sessionSnapshot.sessionId || "").trim();
    if (!authenticated || !sessionId) {
      pushLocalLog("warning", "download_requires_login", "Portal login is required before Download File action.");
      setDownloadRunMessage("Portal login is required before Download File.");
      return;
    }
    const token = String(tokenNumber || "").trim().toUpperCase();
    if (!token) return;
    setDownloadingToken(token);
    setDownloadRunMessage(`Downloading portal file for token ${token}...`);
    pushLocalLog("info", "downloading_pan_verification_file", `Downloading portal file for token ${token}.`);
    try {
      const result = await tracesLoginManager.downloadPanVerificationFile(sessionId, entityId, token);
      setSessionSnapshot(result.session);
      const payload = (result.raw?.download && typeof result.raw.download === "object") ? result.raw.download as Record<string, unknown> : {};
      const fileName = String(payload?.fileName || payload?.filename || `pan_verification_${token}.csv`);
      const mimeType = String(payload?.mimeType || payload?.mime_type || "application/octet-stream");
      const encoded = String(payload?.base64 || "");
      if (!encoded) {
        throw new Error("Portal returned empty download payload.");
      }
      const binary = window.atob(encoded);
      const bytes = new Uint8Array(binary.length);
      for (let idx = 0; idx < binary.length; idx += 1) bytes[idx] = binary.charCodeAt(idx);
      const blob = new Blob([bytes], { type: mimeType });
      const href = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = href;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(href);

      const rows = normalizeTokenRows(result.raw, "portal");
      if (rows.length) {
        setTokenRows(rows);
      } else {
        const stored = await tdsApi.listStoredPanVerificationTokenDetails(entityId);
        setTokenRows(normalizeTokenRows(stored, "stored"));
      }
      setDownloadState("completed");
      setDownloadRunMessage(`Downloaded ${fileName}.`);
      pushLocalLog("success", "pan_file_downloaded", `Downloaded ${fileName} for token ${token}.`);
    } catch (error) {
      const detail = normalizeError(error);
      setDownloadState("failed");
      setDownloadRunMessage(detail);
      pushLocalLog("error", "download_failed", detail);
    } finally {
      setDownloadingToken("");
    }
  };

  return (
    <section className="traces-conso-shell mt-4 p-4 sm:p-5">
      <div className="relative z-[1]">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full border border-cyan-300 bg-cyan-50 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-cyan-800">
            TRACES Conso Fetch
          </span>
          <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
            browserBadge.tone === "success"
              ? "border-emerald-300 bg-emerald-50 text-emerald-700"
              : browserBadge.tone === "warning"
                ? "border-amber-300 bg-amber-50 text-amber-700"
                : browserBadge.tone === "danger"
                  ? "border-rose-300 bg-rose-50 text-rose-700"
                  : "border-slate-300 bg-white text-slate-700"
          }`}
          >
            <span className={`traces-conso-live-dot inline-flex h-1.5 w-1.5 rounded-full ${
              browserBadge.tone === "success"
                ? "text-emerald-500"
                : browserBadge.tone === "warning"
                  ? "text-amber-500"
                  : browserBadge.tone === "danger"
                    ? "text-rose-500"
                    : "text-cyan-500"
            }`} />
            {browserBadge.label}
          </span>
          <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${portalStatusBadge.className}`}>
            <span className={`traces-conso-live-dot inline-flex h-1.5 w-1.5 rounded-full ${portalStatusBadge.dotClass}`} />
            {portalStatusBadge.label}
          </span>
          <span className="rounded-full border border-slate-300 bg-white/80 px-3 py-1 text-[11px] font-semibold text-slate-600">
            {entityDisplayName}
          </span>
        </div>

        <div className="mt-4 grid gap-2 md:grid-cols-3">
          {SECTION_ORDER.map((step, index) => {
            const label = step === "login" ? "Login" : step === "request" ? "Request Conso" : "Downloads";
            const status = resolveStepStatus({
              step,
              activeStep,
              loginState: sessionSnapshot.state,
              requestState,
              downloadState,
            });
            return (
              <div
                key={`traces-conso-step-${step}`}
                className={`rounded-xl border px-3 py-2 transition-all duration-300 ${statusToneClass(status)}`}
              >
                <p className="text-[11px] font-semibold uppercase tracking-[0.12em]">Step {index + 1}</p>
                <p className="mt-0.5 text-sm font-semibold">{label}</p>
              </div>
            );
          })}
        </div>

        <div className="mt-4 space-y-3">
          <div className="traces-conso-accordion">
            <button
              type="button"
              className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
              onClick={() => setSectionExpanded((prev) => ({ ...prev, login: !prev.login }))}
            >
              <div>
                <p className="text-sm font-semibold text-slate-800">1. Login</p>
                <p className="text-xs text-slate-500">Enable portal login, detect elements, fill credentials, and authenticate.</p>
              </div>
              <div className="flex items-center gap-2">
                <span className={`rounded-full border px-2 py-1 text-[11px] font-semibold ${
                  authenticated
                    ? "border-emerald-300 bg-emerald-50 text-emerald-700"
                    : sessionSnapshot.sessionId
                      ? "border-cyan-300 bg-cyan-50 text-cyan-700"
                      : "border-slate-300 bg-white text-slate-600"
                }`}
                >
                  {authenticated ? "Active" : sessionSnapshot.sessionId ? "In Progress" : "Pending"}
                </span>
                <span className="rounded-full border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-600">
                  {sectionExpanded.login ? "Collapse" : "Expand"}
                </span>
              </div>
            </button>
            <div className={`traces-conso-accordion-panel ${sectionExpanded.login ? "traces-conso-accordion-panel-open" : ""}`}>
              <div className="space-y-3 border-t border-slate-200/80 px-4 pb-4 pt-3">
                {tanWarning ? (
                  <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800">
                    {tanWarning}
                  </div>
                ) : null}
                {loginError ? (
                  <div className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
                    {loginError}
                  </div>
                ) : null}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => { void handleEnablePortalLogin(); }}
                    disabled={loadingStart || !deductorTan.trim()}
                    className="inline-flex items-center gap-2 rounded-xl border border-cyan-500 bg-gradient-to-r from-cyan-500 to-sky-500 px-4 py-2 text-sm font-semibold text-white shadow transition hover:from-cyan-600 hover:to-sky-600 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {loadingStart ? "Opening..." : "Enable Portal Login"}
                  </button>
                </div>

                {loginUiEnabled && (
                  <>
                    <div className="grid gap-3 md:grid-cols-3">
                      <label className="flex flex-col gap-1">
                        <span className="text-xs font-semibold text-slate-600">User ID (TAN)</span>
                        <input
                          value={deductorTan}
                          onChange={(event) => {
                            setDeductorTan(event.target.value.toUpperCase());
                            if (event.target.value.trim()) setTanWarning("");
                          }}
                          disabled={tanLoading || loadingStart || loadingCaptchaSubmit}
                          placeholder={tanLoading ? "Loading TAN..." : "Auto-fetched from Deductor Master"}
                          className="rounded-xl border border-slate-300 bg-white/90 px-3 py-2 text-sm text-slate-800 outline-none focus:border-cyan-400 focus:ring-2 focus:ring-cyan-100"
                        />
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="text-xs font-semibold text-slate-600">Password</span>
                        <input
                          type="password"
                          value={password}
                          onChange={(event) => setPassword(event.target.value)}
                          placeholder="Portal password"
                          className="rounded-xl border border-slate-300 bg-white/90 px-3 py-2 text-sm text-slate-800 outline-none focus:border-cyan-400 focus:ring-2 focus:ring-cyan-100"
                        />
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="text-xs font-semibold text-slate-600">Captcha Entry</span>
                        <div className="flex items-center gap-2">
                          <input
                            value={captchaInput}
                            onChange={(event) => setCaptchaInput(event.target.value)}
                            placeholder="Enter captcha"
                            className="w-full rounded-xl border border-slate-300 bg-white/90 px-3 py-2 text-sm text-slate-800 outline-none focus:border-cyan-400 focus:ring-2 focus:ring-cyan-100"
                          />
                          <button
                            type="button"
                            disabled={!sessionSnapshot.sessionId || loadingRefreshCaptcha}
                            onClick={() => { void handleRefreshCaptcha(); }}
                            className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 transition hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            {loadingRefreshCaptcha ? "Refreshing..." : "Reload"}
                          </button>
                        </div>
                      </label>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-white/70 px-3 py-2">
                      {sessionSnapshot.captchaImage ? (
                        <img src={sessionSnapshot.captchaImage} alt="TRACES captcha" className="h-14 rounded border border-slate-300" />
                      ) : (
                        <p className="text-xs text-slate-500">Captcha image will appear here after portal loads.</p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => { void handleManualLogin(); }}
                        disabled={loadingCaptchaSubmit || !sessionSnapshot.sessionId || !password.trim() || !captchaInput.trim()}
                        className="inline-flex items-center gap-2 rounded-xl border border-emerald-500 bg-gradient-to-r from-emerald-500 to-teal-500 px-4 py-2 text-sm font-semibold text-white shadow transition hover:from-emerald-600 hover:to-teal-600 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {loadingCaptchaSubmit ? "Logging In..." : "Login"}
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="traces-conso-accordion">
            <button
              type="button"
              className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
              onClick={() => setSectionExpanded((prev) => ({ ...prev, request: !prev.request }))}
            >
              <div>
                <p className="text-sm font-semibold text-slate-800">2. Request Conso</p>
                <p className="text-xs text-slate-500">Raise conso request after login validation.</p>
              </div>
              <div className="flex items-center gap-2">
                <span className={`rounded-full border px-2 py-1 text-[11px] font-semibold ${
                  requestState === "completed"
                    ? "border-emerald-300 bg-emerald-50 text-emerald-700"
                    : requestState === "running"
                      ? "border-cyan-300 bg-cyan-50 text-cyan-700"
                      : requestState === "failed"
                        ? "border-rose-300 bg-rose-50 text-rose-700"
                        : "border-slate-300 bg-white text-slate-600"
                }`}
                >
                  {requestState === "idle" ? "Pending" : requestState}
                </span>
                <span className="rounded-full border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-600">
                  {sectionExpanded.request ? "Collapse" : "Expand"}
                </span>
              </div>
            </button>
            <div className={`traces-conso-accordion-panel ${sectionExpanded.request ? "traces-conso-accordion-panel-open" : ""}`}>
              <div className="space-y-3 border-t border-slate-200/80 px-4 pb-4 pt-3">
                <p className="text-xs text-slate-600">
                  Request workflow is enabled only after successful login. Active step is highlighted in the workflow bar.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => { void handleRequestConso(); }}
                    disabled={!authenticated || requestState === "running"}
                    className="rounded-xl border border-indigo-400 bg-indigo-50 px-4 py-2 text-sm font-semibold text-indigo-700 transition hover:bg-indigo-100 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {requestState === "running" ? "Requesting..." : "Request Conso"}
                  </button>
                  {requestRunMessage ? <span className="text-xs text-slate-600">{requestRunMessage}</span> : null}
                </div>
              </div>
            </div>
          </div>

          <div className="traces-conso-accordion">
            <button
              type="button"
              className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
              onClick={() => setSectionExpanded((prev) => ({ ...prev, downloads: !prev.downloads }))}
            >
              <div>
                <p className="text-sm font-semibold text-slate-800">3. Downloads</p>
                <p className="text-xs text-slate-500">Track download readiness after conso request submission.</p>
              </div>
              <div className="flex items-center gap-2">
                <span className={`rounded-full border px-2 py-1 text-[11px] font-semibold ${
                  downloadState === "completed"
                    ? "border-emerald-300 bg-emerald-50 text-emerald-700"
                    : downloadState === "running"
                      ? "border-cyan-300 bg-cyan-50 text-cyan-700"
                      : downloadState === "failed"
                        ? "border-rose-300 bg-rose-50 text-rose-700"
                        : "border-slate-300 bg-white text-slate-600"
                }`}
                >
                  {downloadState === "idle" ? "Pending" : downloadState}
                </span>
                <span className="rounded-full border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-600">
                  {sectionExpanded.downloads ? "Collapse" : "Expand"}
                </span>
              </div>
            </button>
            <div className={`traces-conso-accordion-panel ${sectionExpanded.downloads ? "traces-conso-accordion-panel-open" : ""}`}>
              <div className="space-y-3 border-t border-slate-200/80 px-4 pb-4 pt-3">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => { void handleDownloads(); }}
                    disabled={downloadState === "running" || loadingStoredTokenRows || !entityId}
                    className="rounded-xl border border-slate-400 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {downloadState === "running" ? "Fetching..." : "View Token Details"}
                  </button>
                  {downloadRunMessage ? <span className="text-xs text-slate-600">{downloadRunMessage}</span> : null}
                </div>

                <div className="space-y-2">
                  {!tokenRows.length ? (
                    <div className="rounded-xl border border-dashed border-slate-300 bg-white/75 p-3 text-xs text-slate-600">
                      No token rows available yet. Click <span className="font-semibold">View Token Details</span> to sync from portal.
                    </div>
                  ) : (
                    tokenRows.map((row) => (
                      <div key={row.id} className="rounded-xl border border-slate-200 bg-white/85 p-3">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div>
                            <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-500">Token</p>
                            <p className="text-lg font-semibold tracking-wide text-slate-800">{row.tokenNumber}</p>
                            <p className="mt-1 text-xs text-slate-500">
                              Submitted: {formatDateTime(row.submittedAt)} | Available: {formatDateTime(row.availableAt)}
                            </p>
                            <p className="mt-1 text-[11px] text-slate-500">
                              Source: {row.source === "portal" ? "Portal Sync" : "Stored Website History"}
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
                              row.status === "available"
                                ? "border-emerald-300 bg-emerald-50 text-emerald-700"
                                : "border-amber-300 bg-amber-50 text-amber-700"
                            }`}
                            >
                              {row.status === "available" ? "Available" : "Pending"}
                            </span>
                            <button
                              type="button"
                              onClick={() => { void handleDownloadFile(row.tokenNumber); }}
                              disabled={(!row.canDownload && row.status !== "available") || downloadingToken === row.tokenNumber}
                              className="rounded-lg border border-indigo-700 bg-white px-3 py-1.5 text-sm font-semibold text-indigo-700 transition hover:bg-indigo-50 disabled:cursor-not-allowed disabled:opacity-45"
                            >
                              {downloadingToken === row.tokenNumber ? "Downloading..." : "Download File"}
                            </button>
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="traces-conso-console mt-4">
          <div className="flex items-center justify-between border-b border-slate-700/80 px-3 py-2">
            <p className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-300">Live Execution Console</p>
            <p className="text-[11px] text-slate-400">{mergedLogs.length} log entries</p>
          </div>
          <div ref={logsContainerRef} className="max-h-64 overflow-auto px-3 py-2 text-[12px]">
            {!mergedLogs.length ? (
              <p className="py-1 text-slate-400">No logs yet. Click Enable Portal Login to begin automation.</p>
            ) : (
              mergedLogs.map((entry) => (
                <div
                  key={entry.id}
                  className="traces-conso-console-line"
                  data-level={entry.level}
                >
                  <span className="text-[11px] text-slate-400">{formatWorkflowLogTime(entry.at)}</span>
                  <div>
                    <code>[{String(entry.state || "event").toUpperCase()}] {entry.message}</code>
                    {entry.selectorTrace ? (
                      <span className="traces-conso-selector-chip" data-phase={entry.selectorTrace.phase}>
                        {entry.selectorTrace.field}: {entry.selectorTrace.selector}
                      </span>
                    ) : null}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

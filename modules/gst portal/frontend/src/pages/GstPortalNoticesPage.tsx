import { useEffect, useMemo, useRef, useState } from "react";

import api from "../../../../../platform/frontend/src/lib/api";
import { useAuth } from "../../../../../platform/frontend/src/contexts/AuthContext";
import { useToast } from "../../../../../platform/frontend/src/contexts/ToastContext";

type NoticeRow = {
  company_id: number;
  gstin: string;
  noticeOrderId: string;
  type: string;
  description: string;
  dateOfIssuance: string;
  dueDate: string;
  documentStatus: string;
  documentCachedAt: string;
  documentError: string;
  documentUrl: string;
  lastFetchedAt: string;
  status: string;
};

type NoticeFilterKey = "noticeOrderId" | "type" | "description" | "dateOfIssuance" | "dueDate";
type NoticeFilters = Record<NoticeFilterKey, string>;

type NoticesListResponse = {
  success?: boolean;
  message?: string;
  rows?: unknown[];
};

type NoticesFetchResponse = {
  success?: boolean;
  status?: string;
  sessionId?: string;
  message?: string;
  messages?: unknown[];
  rows?: unknown[];
  warning?: string;
  error?: string;
};

type NoticesStatusResponse = {
  success?: boolean;
  sessionId?: string;
  status?: string;
  messages?: unknown[];
  rows?: unknown[];
  warning?: string;
  error?: string;
};

type NoticeViewResponse = {
  success?: boolean;
  status?: string;
  message?: string;
  documentType?: string;
  htmlContent?: string;
  documentUrl?: string;
};

type NoticeDownloadResponse = {
  success?: boolean;
  status?: string;
  message?: string;
  fileName?: string;
  downloadUrl?: string;
};

type AutomationMode = "portal_window" | "in_app_captcha";

type GstCaptchaSessionResponse = {
  success?: boolean;
  sessionId?: string;
  status?: string;
  message?: string;
  messages?: unknown[];
  warning?: string;
  error?: string;
  captchaImage?: string;
  captchaInvalid?: boolean;
  usernameStatus?: string;
  passwordStatus?: string;
  gstin?: string;
};

const SELECTED_COMPANY_KEY = "selected_company_id";
const SELECTED_COMPANY_EVENT = "selected-company-id-change";
const SELECTED_ENTITY_GSTIN_EVENT = "selected-entity-gstin-id-change";

function asText(value: unknown, fallback = ""): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return fallback;
}

function asNumber(value: unknown, fallback = 0): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function getSelectedCompanyId(): number | null {
  const raw = localStorage.getItem(SELECTED_COMPANY_KEY);
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function normalizeWorkspaceRole(value: unknown): "owner" | "admin" | "editor" | "reviewer" | "viewer" {
  const role = asText(value, "viewer").trim().toLowerCase();
  if (role === "owner" || role === "business_owner") return "owner";
  if (role === "admin") return "admin";
  if (role === "editor") return "editor";
  if (role === "reviewer") return "reviewer";
  return "viewer";
}

function workspaceRoleCanRunWorkflow(value: unknown): boolean {
  const role = normalizeWorkspaceRole(value);
  return role === "owner" || role === "admin" || role === "editor" || role === "reviewer";
}

function normalizeNoticeRow(raw: unknown): NoticeRow {
  const row = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return {
    company_id: asNumber(row.company_id, 0),
    gstin: asText(row.gstin, ""),
    noticeOrderId: asText(row.noticeOrderId, ""),
    type: asText(row.type, ""),
    description: asText(row.description, ""),
    dateOfIssuance: asText(row.dateOfIssuance, ""),
    dueDate: asText(row.dueDate, "NA") || "NA",
    documentStatus: asText(row.documentStatus, ""),
    documentCachedAt: asText(row.documentCachedAt, ""),
    documentError: asText(row.documentError, ""),
    documentUrl: asText(row.documentUrl, ""),
    lastFetchedAt: asText(row.lastFetchedAt, ""),
    status: asText(row.status, "Fetched") || "Fetched",
  };
}

function normalizeNoticeRows(rawRows: unknown): NoticeRow[] {
  if (!Array.isArray(rawRows)) return [];
  return rawRows
    .map((row) => normalizeNoticeRow(row))
    .filter((row) => Boolean(row.noticeOrderId));
}

function mergeMessages(current: string[], incoming: unknown): string[] {
  const next = Array.isArray(incoming) ? incoming.map((item) => asText(item, "").trim()).filter(Boolean) : [];
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const item of [...current, ...next]) {
    const key = item.trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    merged.push(key);
  }
  return merged;
}

function resolveErrorMessage(error: unknown, fallback: string): string {
  const err = error as any;
  const detail = asText(err?.response?.data?.detail, "").trim();
  if (detail) return detail;
  const message = asText(err?.message, "").trim();
  if (message) return message;
  return fallback;
}

function normalizeApiPath(downloadUrl: string): string {
  if (!downloadUrl) return "";
  if (downloadUrl.startsWith("/api/")) return downloadUrl.slice(4);
  if (downloadUrl === "/api") return "/";
  if (downloadUrl.startsWith("/api")) return downloadUrl.slice(4) || "/";
  return downloadUrl;
}

function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName || "notice-document.pdf";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function openBlobInNewTab(blob: Blob) {
  const url = URL.createObjectURL(blob);
  const popup = window.open(url, "_blank", "noopener,noreferrer");
  if (!popup) {
    URL.revokeObjectURL(url);
    throw new Error("Popup blocked. Allow popups to view notice.");
  }
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export default function GstPortalNoticesPage() {
  const { user } = useAuth();
  const toast = useToast();
  const captchaHintShownRef = useRef(false);
  const [companyId, setCompanyId] = useState<number | null>(() => getSelectedCompanyId());
  const [rows, setRows] = useState<NoticeRow[]>([]);
  const [filters, setFilters] = useState<NoticeFilters>({
    noticeOrderId: "",
    type: "",
    description: "",
    dateOfIssuance: "",
    dueDate: "",
  });
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [loading, setLoading] = useState(true);
  const [fetching, setFetching] = useState(false);
  const [sessionId, setSessionId] = useState("");
  const [automationMode, setAutomationMode] = useState<AutomationMode>("portal_window");
  const [captchaSessionId, setCaptchaSessionId] = useState("");
  const [captchaImage, setCaptchaImage] = useState("");
  const [captchaInput, setCaptchaInput] = useState("");
  const [captchaGstin, setCaptchaGstin] = useState("");
  const [captchaLogs, setCaptchaLogs] = useState<string[]>([]);
  const [captchaBusy, setCaptchaBusy] = useState(false);
  const [captchaError, setCaptchaError] = useState("");
  const [usernameStatus, setUsernameStatus] = useState("Unknown");
  const [passwordStatus, setPasswordStatus] = useState("Unknown");
  const [status, setStatus] = useState("idle");
  const [messages, setMessages] = useState<string[]>([]);
  const [showLogs, setShowLogs] = useState(false);
  const [error, setError] = useState("");
  const [warning, setWarning] = useState("");
  const [viewingId, setViewingId] = useState("");
  const [downloadingId, setDownloadingId] = useState("");

  const filteredRows = useMemo(() => {
    const entries = (Object.entries(filters) as Array<[NoticeFilterKey, string]>).map(
      ([key, value]) => [key, value.trim().toLowerCase()] as const,
    );
    return rows.filter((row) =>
      entries.every(([key, value]) => {
        if (!value) return true;
        return asText(row[key as keyof NoticeRow], "").toLowerCase().includes(value);
      }),
    );
  }, [filters, rows]);
  const totalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const visibleRows = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredRows.slice(start, start + pageSize);
  }, [filteredRows, page, pageSize]);
  const pageNumbers = useMemo(() => Array.from({ length: totalPages }, (_, idx) => idx + 1), [totalPages]);
  const startRow = filteredRows.length ? (page - 1) * pageSize + 1 : 0;
  const endRow = Math.min(page * pageSize, filteredRows.length);
  const hasProgressBox = fetching || status !== "idle" || messages.length > 0;
  const permissionSet = useMemo(
    () => new Set((user?.permissions || []).map((value) => asText(value).trim().toLowerCase()).filter(Boolean)),
    [user?.permissions],
  );
  const isMasterAdmin = asText(user?.role).trim().toUpperCase() === "MASTER_ADMIN";
  const canRunWorkflow = useMemo(
    () =>
      isMasterAdmin ||
      workspaceRoleCanRunWorkflow(user?.workspace_role) ||
      permissionSet.has("gst_portal.run_workflow"),
    [isMasterAdmin, permissionSet, user?.workspace_role],
  );

  useEffect(() => {
    setPage(1);
  }, [filters, pageSize, rows.length]);

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  function updateFilter(key: NoticeFilterKey, value: string) {
    setFilters((current) => ({ ...current, [key]: value }));
  }

  function clearFilters() {
    setFilters({
      noticeOrderId: "",
      type: "",
      description: "",
      dateOfIssuance: "",
      dueDate: "",
    });
  }

  function appendCaptchaLogs(lines: unknown) {
    const normalized = Array.isArray(lines)
      ? lines.map((item) => asText(item, "").trim()).filter(Boolean)
      : [];
    if (!normalized.length) return;
    setCaptchaLogs((current) => {
      const seen = new Set<string>(current);
      const next = [...current];
      for (const line of normalized) {
        if (seen.has(line)) continue;
        seen.add(line);
        next.push(line);
      }
      return next;
    });
  }

  async function startInAppCaptchaSession() {
    if (!companyId) {
      toast.error("Select a company first.");
      return;
    }
    setCaptchaBusy(true);
    setCaptchaError("");
    setCaptchaLogs(["Preparing GST login session", "Filling saved username and password"]);
    try {
      const response = await api.post<GstCaptchaSessionResponse>("/gst-portal/session/start-captcha", {
        clientId: companyId,
        workflow: "notices",
        subWorkflow: "notices-and-orders",
      });
      const nextSessionId = asText(response.data?.sessionId, "");
      if (!nextSessionId) throw new Error("Captcha session was not created.");
      setCaptchaSessionId(nextSessionId);
      setCaptchaImage(asText(response.data?.captchaImage, ""));
      setCaptchaGstin(asText(response.data?.gstin, ""));
      setUsernameStatus(asText(response.data?.usernameStatus, "Unknown"));
      setPasswordStatus(asText(response.data?.passwordStatus, "Unknown"));
      appendCaptchaLogs(response.data?.messages);
      const nextError = asText(response.data?.error, "");
      if (nextError) {
        setCaptchaError(nextError);
        toast.error(nextError);
      } else {
        toast.info("Captcha loaded. Enter captcha and click Fetch.");
      }
    } catch (error: unknown) {
      const message = resolveErrorMessage(error, "Failed to load GST captcha.");
      setCaptchaError(message);
      toast.error(message);
    } finally {
      setCaptchaBusy(false);
    }
  }

  async function refreshInAppCaptcha() {
    if (!captchaSessionId) {
      await startInAppCaptchaSession();
      return;
    }
    setCaptchaBusy(true);
    setCaptchaError("");
    try {
      const response = await api.post<GstCaptchaSessionResponse>("/gst-portal/session/refresh-captcha", {
        sessionId: captchaSessionId,
      });
      const nextImage = asText(response.data?.captchaImage, "");
      if (nextImage) setCaptchaImage(nextImage);
      setCaptchaInput("");
      appendCaptchaLogs(["Captcha refreshed", ...(Array.isArray(response.data?.messages) ? response.data?.messages : [])]);
    } catch (error: unknown) {
      const message = resolveErrorMessage(error, "Failed to refresh GST captcha.");
      setCaptchaError(message);
      toast.error(message);
    } finally {
      setCaptchaBusy(false);
    }
  }

  async function cancelInAppCaptchaSession() {
    if (!captchaSessionId) return;
    setCaptchaBusy(true);
    try {
      await api.post("/gst-portal/session/cancel", { sessionId: captchaSessionId });
    } catch {
      // Best-effort cancel.
    } finally {
      setCaptchaBusy(false);
      setCaptchaSessionId("");
      setCaptchaImage("");
      setCaptchaInput("");
      setCaptchaGstin("");
      setCaptchaLogs([]);
      setCaptchaError("");
      setUsernameStatus("Unknown");
      setPasswordStatus("Unknown");
    }
  }

  async function loadSavedNotices() {
    setLoading(true);
    setError("");
    try {
      const response = await api.get<NoticesListResponse>("/gst-portal/notices");
      setRows(normalizeNoticeRows(response.data?.rows));
    } catch (loadError) {
      setError(resolveErrorMessage(loadError, "Failed to load saved notices."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadSavedNotices();
  }, []);

  useEffect(() => {
    const handleCompanyChange = () => {
      setCompanyId(getSelectedCompanyId());
      setSessionId("");
      setStatus("idle");
      setFetching(false);
      setMessages([]);
      setCaptchaSessionId("");
      setCaptchaImage("");
      setCaptchaInput("");
      setCaptchaGstin("");
      setCaptchaLogs([]);
      setCaptchaError("");
      setCaptchaBusy(false);
      setUsernameStatus("Unknown");
      setPasswordStatus("Unknown");
      setShowLogs(false);
      setWarning("");
      setError("");
      void loadSavedNotices();
    };
    window.addEventListener(SELECTED_COMPANY_EVENT, handleCompanyChange);
    window.addEventListener(SELECTED_ENTITY_GSTIN_EVENT, handleCompanyChange);
    return () => {
      window.removeEventListener(SELECTED_COMPANY_EVENT, handleCompanyChange);
      window.removeEventListener(SELECTED_ENTITY_GSTIN_EVENT, handleCompanyChange);
    };
  }, []);

  useEffect(() => {
    if (automationMode === "in_app_captcha") return;
    if (!captchaSessionId) return;
    void cancelInAppCaptchaSession();
  }, [automationMode]);

  useEffect(() => {
    if (!sessionId || !fetching) return;

    const timer = window.setInterval(async () => {
      try {
        const response = await api.get<NoticesStatusResponse>("/gst-portal/notices/table", {
          params: { sessionId },
        });
        const nextStatus = asText(response.data?.status, "unknown");
        const nextError = asText(response.data?.error, "");
        const nextWarning = asText(response.data?.warning, "");
        const nextRows = normalizeNoticeRows(response.data?.rows);

        setStatus(nextStatus);
        setMessages((current) => mergeMessages(current, response.data?.messages));
        if (nextRows.length) setRows(nextRows);
        if (nextWarning) setWarning(nextWarning);

        if (
          !captchaHintShownRef.current &&
          (nextStatus === "waiting_portal_captcha" || nextStatus === "waiting_manual_login")
        ) {
          captchaHintShownRef.current = true;
          toast.info("Waiting for manual captcha/login in original GST portal window.");
        }

        if (nextStatus === "completed") {
          setFetching(false);
          toast.success(nextWarning ? `Completed with warning: ${nextWarning}` : "Notices fetched successfully.");
          void loadSavedNotices();
        } else if (nextStatus === "failed") {
          setFetching(false);
          const message = nextError || "Notices fetch failed.";
          setError(message);
          toast.error(message);
        }
      } catch (pollError) {
        const detail = resolveErrorMessage(pollError, "Unable to check notices fetch status.");
        setFetching(false);
        setError(detail);
        toast.error(detail);
      }
    }, 1500);

    return () => window.clearInterval(timer);
  }, [sessionId, fetching, toast]);

  async function startFetch() {
    if (!companyId) {
      toast.error("Select a company first.");
      return;
    }
    if (!canRunWorkflow) {
      toast.error("Your role does not allow GST notices fetch actions.");
      return;
    }
    if (automationMode === "in_app_captcha") {
      if (!captchaSessionId) {
        await startInAppCaptchaSession();
        return;
      }
      const captchaValue = captchaInput.trim();
      if (!captchaValue) {
        const message = "Enter GST captcha.";
        setCaptchaError(message);
        toast.error(message);
        return;
      }
      captchaHintShownRef.current = false;
      setFetching(true);
      setShowLogs(false);
      setError("");
      setWarning("");
      setStatus("captcha_submitted");
      setMessages(["Submitting captcha", "Running selected workflow"]);
      setCaptchaBusy(true);
      try {
        const response = await api.post<GstCaptchaSessionResponse>("/gst-portal/session/submit-captcha-and-run", {
          sessionId: captchaSessionId,
          clientId: companyId,
          captcha: captchaValue,
          workflow: "notices",
          subWorkflow: "notices-and-orders",
          payload: {},
        });
        appendCaptchaLogs(response.data?.messages);
        const invalidCaptcha = Boolean(response.data?.captchaInvalid);
        if (invalidCaptcha || response.data?.success === false) {
          setFetching(false);
          const message = asText(response.data?.message, "Invalid captcha. Please refresh captcha and try again.");
          const nextImage = asText(response.data?.captchaImage, "");
          if (nextImage) setCaptchaImage(nextImage);
          setCaptchaError(message);
          toast.error(message);
          return;
        }
        const nextSessionId = asText(response.data?.sessionId, "") || captchaSessionId;
        setSessionId(nextSessionId);
        setStatus(asText(response.data?.status, "running_workflow"));
        setMessages((current) => mergeMessages(current, response.data?.messages));
        setCaptchaError("");
        setCaptchaInput("");
        setCaptchaSessionId("");
        toast.info(asText(response.data?.message, "Captcha submitted. Running selected workflow."));
      } catch (fetchError) {
        setFetching(false);
        const message = resolveErrorMessage(fetchError, "Failed to submit captcha.");
        setCaptchaError(message);
        toast.error(message);
      } finally {
        setCaptchaBusy(false);
      }
      return;
    }

    captchaHintShownRef.current = false;
    setFetching(true);
    setShowLogs(false);
    setError("");
    setWarning("");
    setStatus("starting");
    setMessages(["Opening GST portal"]);
    try {
      const response = await api.post<NoticesFetchResponse>("/gst-portal/notices/fetch", {
        company_id: companyId,
      });
      const nextSessionId = asText(response.data?.sessionId, "");
      const nextStatus = asText(response.data?.status, "starting");
      const nextRows = normalizeNoticeRows(response.data?.rows);
      const nextWarning = asText(response.data?.warning, "");
      const nextError = asText(response.data?.error, "");

      if (!nextSessionId) {
        throw new Error("Notice session was not created.");
      }

      setSessionId(nextSessionId);
      setStatus(nextStatus);
      setMessages((current) => mergeMessages(current, response.data?.messages));
      if (nextRows.length) setRows(nextRows);
      if (nextWarning) setWarning(nextWarning);
      if (nextError) setError(nextError);

      toast.info("Original GST portal opened. Enter captcha there and click Login.");

      if (nextStatus === "completed") {
        setFetching(false);
        toast.success("Notices fetched successfully.");
        void loadSavedNotices();
      } else if (nextStatus === "failed") {
        setFetching(false);
        const message = nextError || "Notices fetch failed.";
        setError(message);
        toast.error(message);
      }
    } catch (fetchError) {
      setFetching(false);
      const message = resolveErrorMessage(fetchError, "Failed to start notices fetch.");
      setError(message);
      toast.error(message);
    }
  }

  async function viewNotice(row: NoticeRow) {
    if (!companyId) {
      toast.error("Select a company first.");
      return;
    }
    setViewingId(row.noticeOrderId);
    try {
      const response = await api.post<NoticeViewResponse>("/gst-portal/notices/view", {
        company_id: companyId,
        sessionId: sessionId || undefined,
        noticeOrderId: row.noticeOrderId,
      });
      const responseMessage = asText(response.data?.message, "");
      if (response.data?.success === false) {
        toast.info(responseMessage || "Click Fetch first to open the live GST portal session.");
        return;
      }
      const htmlContent = asText(response.data?.htmlContent, "");
      const documentUrl = asText(response.data?.documentUrl, "");
      if (htmlContent) {
        const popup = window.open("", "_blank");
        if (!popup) {
          throw new Error("Popup blocked. Allow popups to view notice.");
        }
        popup.document.open();
        popup.document.write(htmlContent);
        popup.document.close();
      } else if (documentUrl) {
        const filePath = normalizeApiPath(documentUrl);
        const fileResponse = await api.get(filePath, { responseType: "blob" });
        openBlobInNewTab(fileResponse.data as Blob);
      } else {
        toast.info(responseMessage || "Notice opened in GST portal browser session.");
      }
    } catch (viewError) {
      toast.error(resolveErrorMessage(viewError, "Failed to open notice."));
    } finally {
      setViewingId("");
    }
  }

  async function downloadNotice(row: NoticeRow) {
    if (!companyId) {
      toast.error("Select a company first.");
      return;
    }
    setDownloadingId(row.noticeOrderId);
    try {
      const response = await api.post<NoticeDownloadResponse>("/gst-portal/notices/download", {
        company_id: companyId,
        sessionId: sessionId || undefined,
        noticeOrderId: row.noticeOrderId,
      });
      const responseMessage = asText(response.data?.message, "");
      if (response.data?.success === false) {
        toast.error(responseMessage || "Click Fetch first to download the original GST portal report.");
        return;
      }
      const downloadUrl = normalizeApiPath(asText(response.data?.downloadUrl, ""));
      const fileName = asText(response.data?.fileName, `${row.noticeOrderId}.pdf`);
      if (!downloadUrl) {
        throw new Error(responseMessage || "Download URL not returned by server.");
      }
      const fileResponse = await api.get(downloadUrl, { responseType: "blob" });
      const blob = fileResponse.data as Blob;
      downloadBlob(blob, fileName);
      toast.success("Notice downloaded.");
    } catch (downloadError) {
      toast.error(resolveErrorMessage(downloadError, "Failed to download notice."));
    } finally {
      setDownloadingId("");
    }
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-semibold text-slate-900">Notices</h1>
            <p className="text-xs text-slate-500">
              {automationMode === "portal_window"
                ? "Fetches notices from GST portal using visible browser login and manual captcha entry on GST portal."
                : "Fetches notices from GST portal using in-app captcha panel without opening GST portal window."}
            </p>
          </div>
          <div className="min-w-[240px]">
            <label className="block text-[11px] font-medium text-slate-500 mb-1">Automation Mode</label>
            <select
              value={automationMode}
              onChange={(event) => setAutomationMode(event.target.value as AutomationMode)}
              disabled={fetching || captchaBusy}
              className="h-9 w-full rounded-md border border-slate-200 bg-white px-3 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-primary-500 disabled:opacity-60"
            >
              <option value="portal_window">Open GST Portal Window</option>
              <option value="in_app_captcha">In-App Captcha Panel</option>
            </select>
          </div>
          <button
            type="button"
            onClick={() => void startFetch()}
            disabled={fetching || captchaBusy || !companyId || !canRunWorkflow}
            className={`inline-flex items-center rounded-md px-4 py-2 text-sm font-semibold text-white ${
              fetching || captchaBusy || !companyId || !canRunWorkflow ? "cursor-not-allowed bg-slate-400" : "bg-primary-600 hover:bg-primary-700"
            }`}
          >
            {fetching ? "Fetching..." : captchaBusy ? "Processing..." : automationMode === "in_app_captcha" && !captchaSessionId ? "Load Captcha" : "Fetch"}
          </button>
        </div>
        {!canRunWorkflow ? <p className="mt-2 text-xs text-amber-700">Your role is read-only for workflow actions in GST Notices.</p> : null}

        {automationMode === "in_app_captcha" ? (
          <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
            <div className="grid gap-3 md:grid-cols-2">
              <div className="space-y-2">
                <p className="text-xs font-semibold text-slate-700">GST Login Captcha</p>
                <p className="text-[11px] text-slate-600">
                  GSTIN selected: {captchaGstin || "Auto from selected company/GSTIN scope"}
                </p>
                <p className="text-[11px] text-slate-600">Username status: {usernameStatus}</p>
                <p className="text-[11px] text-slate-600">Password status: {passwordStatus}</p>
                <div className="h-20 w-52 overflow-hidden rounded border border-slate-200 bg-white flex items-center justify-center">
                  {captchaImage ? (
                    <img src={captchaImage} alt="GST captcha" className="max-h-full max-w-full object-contain" />
                  ) : (
                    <span className="text-[11px] text-slate-500">Captcha not loaded</span>
                  )}
                </div>
                <input
                  value={captchaInput}
                  onChange={(event) => setCaptchaInput(event.target.value)}
                  placeholder="Enter GST captcha"
                  className="h-9 w-full rounded-md border border-slate-200 bg-white px-3 text-sm"
                />
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void startFetch()}
                    disabled={fetching || captchaBusy || !captchaSessionId || !captchaInput.trim() || !canRunWorkflow}
                    className="h-8 rounded-md bg-primary-600 px-3 text-xs font-medium text-white hover:bg-primary-700 disabled:opacity-60"
                  >
                    Submit
                  </button>
                  <button
                    type="button"
                    onClick={() => void refreshInAppCaptcha()}
                    disabled={captchaBusy}
                    className="h-8 rounded-md border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                  >
                    Refresh Captcha
                  </button>
                  <button
                    type="button"
                    onClick={() => void cancelInAppCaptchaSession()}
                    disabled={!captchaSessionId || captchaBusy}
                    className="h-8 rounded-md border border-rose-200 bg-rose-50 px-3 text-xs font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-60"
                  >
                    Cancel Session
                  </button>
                </div>
              </div>
              <div>
                <p className="text-xs font-semibold text-slate-700 mb-2">Status Log</p>
                <div className="h-40 overflow-auto rounded border border-slate-200 bg-white p-2">
                  {captchaLogs.length ? (
                    captchaLogs.map((line, idx) => (
                      <p key={`${idx}-${line}`} className="mb-1 text-[11px] leading-4 text-slate-700 last:mb-0">
                        {line}
                      </p>
                    ))
                  ) : (
                    <p className="text-[11px] text-slate-500">Preparing GST login session logs will appear here.</p>
                  )}
                </div>
              </div>
            </div>
            {captchaError ? <p className="mt-2 text-xs text-rose-700">{captchaError}</p> : null}
          </div>
        ) : null}

        {warning ? <p className="mt-3 text-xs text-amber-700">{warning}</p> : null}
        {error ? <p className="mt-3 text-xs text-rose-700">{error}</p> : null}
        {hasProgressBox ? (
          <div className="relative mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
            <div className="flex items-center justify-between gap-3">
              <div className="text-xs text-slate-700">
                Automation status: <span className="font-semibold uppercase">{status || "idle"}</span>
              </div>
              <button
                type="button"
                onClick={() => setShowLogs((current) => !current)}
                className="inline-flex h-7 items-center gap-1 rounded border border-slate-300 bg-white px-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                <span aria-hidden="true">[]</span>
                <span>Logs</span>
              </button>
            </div>
            {showLogs ? (
              <div className="absolute right-2 bottom-10 z-20 w-[320px] max-w-[calc(100vw-40px)] rounded-md border border-slate-300 bg-white p-2 shadow-lg">
                <div className="max-h-48 overflow-y-auto rounded border border-slate-200 bg-slate-50 p-2">
                  {messages.length ? (
                    messages.map((line, idx) => (
                      <p key={`${idx}-${line}`} className="mb-1 text-[11px] leading-4 text-slate-700 last:mb-0">
                        {line}
                      </p>
                    ))
                  ) : (
                    <p className="text-[11px] text-slate-500">No logs yet.</p>
                  )}
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
          <div>
            <p className="text-base font-semibold text-slate-900">List of Notices & Orders issued by Authorities</p>
            <p className="text-xs text-slate-500">
              Status: <span className="font-medium">{status || "idle"}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={clearFilters}
            className="text-xs font-medium text-slate-500 hover:text-primary-700"
          >
            Clear
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-[1040px] border-collapse text-sm">
            <thead>
              <tr className="bg-slate-100">
                <th className="border border-slate-200 px-3 py-3 text-left font-semibold text-slate-900">
                  Notice/Demand
                  <br />
                  Order Id
                </th>
                <th className="border border-slate-200 px-3 py-3 text-left font-semibold text-slate-900">Type</th>
                <th className="border border-slate-200 px-3 py-3 text-left font-semibold text-slate-900">
                  Notice / Order Description
                </th>
                <th className="border border-slate-200 px-3 py-3 text-left font-semibold text-slate-900">
                  Date of
                  <br />
                  Issuance
                </th>
                <th className="border border-slate-200 px-3 py-3 text-left font-semibold text-slate-900">Due Date</th>
                <th className="border border-slate-200 px-3 py-3 text-center font-semibold text-slate-900">Action</th>
              </tr>
              <tr className="bg-slate-50">
                <th className="border border-slate-200 px-2 py-2">
                  <input
                    value={filters.noticeOrderId}
                    onChange={(event) => updateFilter("noticeOrderId", event.target.value)}
                    className="h-9 w-full border border-slate-300 bg-white px-2 text-xs text-slate-700 outline-none focus:border-primary-500"
                    aria-label="Filter notice order id"
                  />
                </th>
                <th className="border border-slate-200 px-2 py-2">
                  <input
                    value={filters.type}
                    onChange={(event) => updateFilter("type", event.target.value)}
                    className="h-9 w-full border border-slate-300 bg-white px-2 text-xs text-slate-700 outline-none focus:border-primary-500"
                    aria-label="Filter notice type"
                  />
                </th>
                <th className="border border-slate-200 px-2 py-2">
                  <input
                    value={filters.description}
                    onChange={(event) => updateFilter("description", event.target.value)}
                    className="h-9 w-full border border-slate-300 bg-white px-2 text-xs text-slate-700 outline-none focus:border-primary-500"
                    aria-label="Filter notice description"
                  />
                </th>
                <th className="border border-slate-200 px-2 py-2">
                  <input
                    value={filters.dateOfIssuance}
                    onChange={(event) => updateFilter("dateOfIssuance", event.target.value)}
                    className="h-9 w-full border border-slate-300 bg-white px-2 text-xs text-slate-700 outline-none focus:border-primary-500"
                    aria-label="Filter date of issuance"
                  />
                </th>
                <th className="border border-slate-200 px-2 py-2">
                  <input
                    value={filters.dueDate}
                    onChange={(event) => updateFilter("dueDate", event.target.value)}
                    className="h-9 w-full border border-slate-300 bg-white px-2 text-xs text-slate-700 outline-none focus:border-primary-500"
                    aria-label="Filter due date"
                  />
                </th>
                <th className="border border-slate-200 px-2 py-2" />
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={6} className="border border-slate-200 px-3 py-8 text-center text-xs text-slate-500">
                    Loading saved notices...
                  </td>
                </tr>
              ) : visibleRows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="border border-slate-200 px-3 py-8 text-center text-xs text-slate-500">
                    No notices or orders found.
                  </td>
                </tr>
              ) : (
                visibleRows.map((row) => (
                  <tr key={`${row.company_id}-${row.noticeOrderId}`} className="bg-white hover:bg-blue-50/40">
                    <td className="whitespace-nowrap border border-slate-200 px-3 py-3 font-semibold text-slate-900">
                      {row.noticeOrderId}
                    </td>
                    <td className="border border-slate-200 px-3 py-3 font-semibold text-slate-900">{row.type || "-"}</td>
                    <td className="min-w-[320px] border border-slate-200 px-3 py-3 font-semibold text-slate-900">
                      {row.description || "-"}
                    </td>
                    <td className="whitespace-nowrap border border-slate-200 px-3 py-3 font-semibold text-slate-900">
                      {row.dateOfIssuance || "-"}
                    </td>
                    <td className="whitespace-nowrap border border-slate-200 px-3 py-3 font-semibold text-slate-900">
                      {row.dueDate || "NA"}
                    </td>
                    <td className="border border-slate-200 px-3 py-3 text-center">
                      <div className="flex flex-wrap items-center justify-center gap-2">
                        <button
                          type="button"
                          onClick={() => void viewNotice(row)}
                          disabled={viewingId === row.noticeOrderId}
                          className="text-sm font-semibold text-primary-700 underline-offset-2 hover:underline disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          {viewingId === row.noticeOrderId ? "Opening..." : "View"}
                        </button>
                        <button
                          type="button"
                          onClick={() => void downloadNotice(row)}
                          disabled={downloadingId === row.noticeOrderId}
                          className="text-xs font-medium text-slate-500 underline-offset-2 hover:text-primary-700 hover:underline disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          {downloadingId === row.noticeOrderId ? "Downloading..." : "Download"}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-4 py-3 text-xs text-slate-600">
          <p className="text-xs text-slate-500">
            Showing {startRow}-{endRow} of {filteredRows.length} notices
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setPage((current) => Math.max(1, current - 1))}
              disabled={page <= 1}
              className="border border-slate-300 px-3 py-2 font-medium text-slate-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              &laquo;
            </button>
            {pageNumbers.map((pageNo) => (
              <button
                key={pageNo}
                type="button"
                onClick={() => setPage(pageNo)}
                className={`border px-3 py-2 font-medium ${
                  page === pageNo
                    ? "border-blue-700 bg-blue-700 text-white"
                    : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                {pageNo}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
              disabled={page >= totalPages}
              className="border border-slate-300 px-3 py-2 font-medium text-slate-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              &raquo;
            </button>
            {[10, 25, 50, 100].map((size) => (
              <button
                key={size}
                type="button"
                onClick={() => setPageSize(size)}
                className={`border px-4 py-2 font-medium ${
                  pageSize === size
                    ? "border-blue-700 bg-blue-700 text-white"
                    : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                {size}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

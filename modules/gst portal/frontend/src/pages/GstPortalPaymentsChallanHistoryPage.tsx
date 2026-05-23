import { useEffect, useMemo, useState } from "react";

import api from "../../../../../platform/frontend/src/lib/api";
import { useToast } from "../../../../../platform/frontend/src/contexts/ToastContext";

type ChallanDepositRow = {
  head: string;
  tax: string;
  interest: string;
  penalty: string;
  fees: string;
  other: string;
  total: string;
};

type ChallanDetail = {
  cpin: string;
  challanGenerationDate: string;
  challanExpiryDate: string;
  modeOfPayment: string;
  taxpayer: {
    gstin: string;
    email: string;
    mobile: string;
    name: string;
    address: string;
  };
  reason: string;
  depositDetails: ChallanDepositRow[];
  cgst: string;
  igst: string;
  cess: string;
  sgst: string;
  totalChallanAmount: string;
  totalChallanAmountInWords: string;
};

type ChallanHistoryRow = {
  clientId: number;
  gstin: string;
  businessName: string;
  cpin: string;
  createdOn: string;
  amount: string;
  mode: string;
  challanReason: string;
  expiryDate: string;
  depositDate: string;
  depositStatus: string;
  downloadStatus: "Downloaded" | "Failed" | "Pending";
  filePath: string;
  downloadDateTime: string;
  errorMessage: string;
  details: ChallanDetail | null;
};

type ChallanFetchResponse = {
  success?: boolean;
  status?: string;
  sessionId?: string;
  message?: string;
  messages?: unknown[];
  warning?: string;
  error?: string;
  rows?: unknown[];
};

type ChallanStatusResponse = {
  success?: boolean;
  status?: string;
  sessionId?: string;
  message?: string;
  messages?: unknown[];
  warning?: string;
  error?: string;
  rows?: unknown[];
};

type ChallanListResponse = {
  success?: boolean;
  rows?: unknown[];
  message?: string;
};

type ChallanDetailResponse = {
  success?: boolean;
  row?: unknown;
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
const DEPOSIT_STATUS_FILTERS = ["All", "PAID", "FAILED", "AWAITING BANK CONFIRMATION", "EXPIRED"] as const;
type SortField = "createdOn" | "cpin" | "amount" | "depositDate";
type SortDirection = "asc" | "desc";

function asText(value: unknown, fallback = ""): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return fallback;
}

function asNumber(value: unknown, fallback = 0): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const cleaned = value.replace(/[^0-9.-]+/g, "");
    if (!cleaned) return fallback;
    const parsed = Number(cleaned);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function parseCreatedOnSortValue(value: string): number {
  const trimmed = (value || "").trim();
  const withTime = trimmed.match(
    /^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/,
  );
  if (withTime) {
    const day = Number(withTime[1]);
    const month = Number(withTime[2]);
    const year = Number(withTime[3]);
    const hours = Number(withTime[4] || "0");
    const minutes = Number(withTime[5] || "0");
    const seconds = Number(withTime[6] || "0");
    return new Date(year, month - 1, day, hours, minutes, seconds).getTime();
  }
  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed) ? parsed : 0;
}

function parseDateSortValue(value: string): number {
  const trimmed = (value || "").trim();
  if (!trimmed || trimmed === "-") return 0;
  const withTime = trimmed.match(
    /^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/,
  );
  if (withTime) {
    const day = Number(withTime[1]);
    const month = Number(withTime[2]);
    const year = Number(withTime[3]);
    const hours = Number(withTime[4] || "0");
    const minutes = Number(withTime[5] || "0");
    const seconds = Number(withTime[6] || "0");
    return new Date(year, month - 1, day, hours, minutes, seconds).getTime();
  }
  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed) ? parsed : 0;
}

function parseCpinSortValue(value: string): number {
  const digits = (value || "").replace(/\D+/g, "");
  if (!digits) return 0;
  const parsed = Number(digits);
  return Number.isFinite(parsed) ? parsed : 0;
}

function getSelectedCompanyId(): number | null {
  const raw = localStorage.getItem(SELECTED_COMPANY_KEY);
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function normalizeDepositDetails(raw: unknown): ChallanDepositRow[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => {
    const row = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
    return {
      head: asText(row.head, ""),
      tax: asText(row.tax, ""),
      interest: asText(row.interest, ""),
      penalty: asText(row.penalty, ""),
      fees: asText(row.fees, ""),
      other: asText(row.other, ""),
      total: asText(row.total, ""),
    };
  });
}

function normalizeChallanDetail(raw: unknown): ChallanDetail | null {
  if (!raw || typeof raw !== "object") return null;
  const detail = raw as Record<string, unknown>;
  const taxpayerRaw = detail.taxpayer && typeof detail.taxpayer === "object" ? (detail.taxpayer as Record<string, unknown>) : {};
  return {
    cpin: asText(detail.cpin, ""),
    challanGenerationDate: asText(detail.challanGenerationDate, ""),
    challanExpiryDate: asText(detail.challanExpiryDate, ""),
    modeOfPayment: asText(detail.modeOfPayment, ""),
    taxpayer: {
      gstin: asText(taxpayerRaw.gstin, ""),
      email: asText(taxpayerRaw.email, ""),
      mobile: asText(taxpayerRaw.mobile, ""),
      name: asText(taxpayerRaw.name, ""),
      address: asText(taxpayerRaw.address, ""),
    },
    reason: asText(detail.reason, ""),
    depositDetails: normalizeDepositDetails(detail.depositDetails),
    cgst: asText(detail.cgst, ""),
    igst: asText(detail.igst, ""),
    cess: asText(detail.cess, ""),
    sgst: asText(detail.sgst, ""),
    totalChallanAmount: asText(detail.totalChallanAmount, ""),
    totalChallanAmountInWords: asText(detail.totalChallanAmountInWords, ""),
  };
}

function normalizeChallanRow(raw: unknown): ChallanHistoryRow {
  const row = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const normalizedDetails = normalizeChallanDetail(row.details);
  const statusText = asText(row.downloadStatus, "Pending").trim().toLowerCase();
  const downloadStatus: ChallanHistoryRow["downloadStatus"] =
    statusText === "downloaded" ? "Downloaded" : statusText === "failed" ? "Failed" : "Pending";
  const isDateOnly = (value: string) => /^\d{2}\/\d{2}\/\d{4}$/.test(value.trim());
  const isDepositDate = (value: string) => {
    const token = value.trim();
    return token === "-" || isDateOnly(token);
  };
  const isStatus = (value: string) =>
    /^(paid|not paid|failed|expired|awaiting(?:\s+bank\s+confirmation)?|awaiting\s+confirmation|processed|pending)(\b.*)?$/i.test(
      value.trim(),
    );
  let challanReason = asText(row.challanReason, "");
  let expiryDate = asText(row.expiryDate, "");
  let depositDate = asText(row.depositDate, "");
  let depositStatus = asText(row.depositStatus, "");
  if (isDateOnly(challanReason) && isDepositDate(expiryDate) && isStatus(depositDate)) {
    const correctedStatus = isStatus(depositStatus) ? depositStatus : depositDate;
    challanReason = "";
    expiryDate = asText(row.challanReason, "");
    depositDate = asText(row.expiryDate, "");
    depositStatus = correctedStatus;
    if (!depositStatus || depositStatus === "-") {
      depositStatus = depositDate;
    }
  }
  return {
    clientId: asNumber(row.clientId, 0),
    gstin: asText(row.gstin, ""),
    businessName: asText(row.businessName, ""),
    cpin: asText(row.cpin, ""),
    createdOn: asText(row.createdOn, ""),
    amount: asText(row.amount, ""),
    mode: asText(row.mode, ""),
    challanReason,
    expiryDate,
    depositDate,
    depositStatus,
    downloadStatus,
    filePath: asText(row.filePath, ""),
    downloadDateTime: asText(row.downloadDateTime, ""),
    errorMessage: asText(row.errorMessage, ""),
    details: normalizedDetails,
  };
}

function normalizeChallanRows(rawRows: unknown): ChallanHistoryRow[] {
  if (!Array.isArray(rawRows)) return [];
  return rawRows
    .map((item) => normalizeChallanRow(item))
    .filter((row) => Boolean(row.cpin));
}

function resolveErrorMessage(error: unknown, fallback: string): string {
  const err = error as any;
  const detail = asText(err?.response?.data?.detail, "").trim();
  if (detail) return detail;
  const message = asText(err?.message, "").trim();
  if (message) return message;
  return fallback;
}

function mergeMessages(current: string[], incoming: unknown): string[] {
  const next = Array.isArray(incoming) ? incoming.map((item) => asText(item, "").trim()).filter(Boolean) : [];
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const item of [...current, ...next]) {
    if (!item || seen.has(item)) continue;
    seen.add(item);
    merged.push(item);
  }
  return merged;
}

function parseDownloadFileNameFromHeader(headerValue: unknown): string {
  const headerText = asText(headerValue, "");
  if (!headerText) return "";
  const utfMatch = headerText.match(/filename\*=UTF-8''([^;]+)/i);
  if (utfMatch && utfMatch[1]) {
    try {
      return decodeURIComponent(utfMatch[1]).replace(/"/g, "").trim();
    } catch (_error) {
      return utfMatch[1].replace(/"/g, "").trim();
    }
  }
  const asciiMatch = headerText.match(/filename=\"?([^\";]+)\"?/i);
  return asciiMatch?.[1]?.trim() || "";
}

function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export default function GstPortalPaymentsChallanHistoryPage() {
  const toast = useToast();
  const [companyId, setCompanyId] = useState<number | null>(() => getSelectedCompanyId());
  const [rows, setRows] = useState<ChallanHistoryRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [fetching, setFetching] = useState(false);
  const [status, setStatus] = useState("idle");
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
  const [messages, setMessages] = useState<string[]>([]);
  const [warning, setWarning] = useState("");
  const [error, setError] = useState("");
  const [showLogs, setShowLogs] = useState(false);

  const [search, setSearch] = useState("");
  const [depositStatusFilter, setDepositStatusFilter] = useState<(typeof DEPOSIT_STATUS_FILTERS)[number]>("All");
  const [sortField, setSortField] = useState<SortField>("createdOn");
  const [sortDirection, setSortDirection] = useState<SortDirection>("desc");

  const [activeTab] = useState("challan-history");
  const [selectedRow, setSelectedRow] = useState<ChallanHistoryRow | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [downloadingCpin, setDownloadingCpin] = useState("");
  const [downloadingAll, setDownloadingAll] = useState(false);

  const filteredRows = useMemo(() => {
    const query = search.trim().toLowerCase();
    let output = rows.filter((row) => {
      if (query && !row.cpin.toLowerCase().includes(query)) return false;
      if (depositStatusFilter !== "All" && row.depositStatus.trim().toUpperCase() !== depositStatusFilter) return false;
      return true;
    });
    output = output.sort((left, right) => {
      if (sortField === "cpin") {
        const leftCpin = parseCpinSortValue(left.cpin);
        const rightCpin = parseCpinSortValue(right.cpin);
        return sortDirection === "asc" ? leftCpin - rightCpin : rightCpin - leftCpin;
      }
      if (sortField === "amount") {
        const leftAmount = asNumber(left.amount, 0);
        const rightAmount = asNumber(right.amount, 0);
        return sortDirection === "asc" ? leftAmount - rightAmount : rightAmount - leftAmount;
      }
      if (sortField === "depositDate") {
        const leftDate = parseDateSortValue(left.depositDate);
        const rightDate = parseDateSortValue(right.depositDate);
        return sortDirection === "asc" ? leftDate - rightDate : rightDate - leftDate;
      }
      const leftDate = parseCreatedOnSortValue(left.createdOn);
      const rightDate = parseCreatedOnSortValue(right.createdOn);
      return sortDirection === "asc" ? leftDate - rightDate : rightDate - leftDate;
    });
    return output;
  }, [rows, search, depositStatusFilter, sortField, sortDirection]);

  const visibleRows = filteredRows;
  const startRow = visibleRows.length ? 1 : 0;
  const endRow = visibleRows.length;
  const hasProgressBox = fetching || status !== "idle" || messages.length > 0;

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
      const response = await api.post<GstCaptchaSessionResponse>("/compliance/gst/session/start-captcha", {
        clientId: companyId,
        workflow: "payments",
        subWorkflow: "challan-history",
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
        toast.info("Captcha loaded. Enter captcha and click Search / Fetch.");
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
      const response = await api.post<GstCaptchaSessionResponse>("/compliance/gst/session/refresh-captcha", {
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
      await api.post("/compliance/gst/session/cancel", { sessionId: captchaSessionId });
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

  async function loadSavedRows(selectedCompanyId = companyId) {
    if (!selectedCompanyId) {
      setRows([]);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const response = await api.get<ChallanListResponse>(`/compliance/gst/payments/challan-history/${selectedCompanyId}`);
      setRows(normalizeChallanRows(response.data?.rows));
    } catch (loadError) {
      setError(resolveErrorMessage(loadError, "Failed to load saved challan history."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadSavedRows();
  }, []);

  useEffect(() => {
    const handleCompanyChange = () => {
      const selected = getSelectedCompanyId();
      setCompanyId(selected);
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
      setWarning("");
      setError("");
      setSelectedRow(null);
      void loadSavedRows(selected);
    };
    window.addEventListener(SELECTED_COMPANY_EVENT, handleCompanyChange);
    return () => window.removeEventListener(SELECTED_COMPANY_EVENT, handleCompanyChange);
  }, []);

  useEffect(() => {
    if (automationMode === "in_app_captcha") return;
    if (!captchaSessionId) return;
    void cancelInAppCaptchaSession();
  }, [automationMode]);

  useEffect(() => {
    if (!fetching || !sessionId) return;
    const timer = window.setInterval(async () => {
      try {
        const response = await api.get<ChallanStatusResponse>("/compliance/gst/payments/challan-history/table", {
          params: { sessionId },
        });
        const nextStatus = asText(response.data?.status, "unknown");
        const nextRows = normalizeChallanRows(response.data?.rows);
        const nextError = asText(response.data?.error, "");
        const nextWarning = asText(response.data?.warning, "");
        setStatus(nextStatus);
        setMessages((current) => mergeMessages(current, response.data?.messages));
        if (nextRows.length) setRows(nextRows);
        if (nextWarning) setWarning(nextWarning);
        if (nextStatus === "completed") {
          setFetching(false);
          toast.success(nextWarning ? `Completed with warning: ${nextWarning}` : "Challan history fetched successfully.");
          void loadSavedRows();
        } else if (nextStatus === "failed") {
          setFetching(false);
          const message = nextError || "Challan history fetch failed.";
          setError(message);
          toast.error(message);
        }
      } catch (pollError) {
        setFetching(false);
        const message = resolveErrorMessage(pollError, "Unable to check challan fetch status.");
        setError(message);
        toast.error(message);
      }
    }, 1500);
    return () => window.clearInterval(timer);
  }, [fetching, sessionId, toast]);

  async function startFetch() {
    if (!companyId) {
      toast.error("Select a company first.");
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
      setFetching(true);
      setShowLogs(false);
      setStatus("captcha_submitted");
      setError("");
      setWarning("");
      setMessages(["Submitting captcha", "Running selected workflow"]);
      setCaptchaBusy(true);
      try {
        const response = await api.post<GstCaptchaSessionResponse>("/compliance/gst/session/submit-captcha-and-run", {
          sessionId: captchaSessionId,
          clientId: companyId,
          captcha: captchaValue,
          workflow: "payments",
          subWorkflow: "challan-history",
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

    setFetching(true);
    setShowLogs(false);
    setStatus("starting");
    setError("");
    setWarning("");
    setMessages([
      "Opening GST portal",
      "Filling login credentials",
      "Waiting for captcha/manual login",
    ]);
    try {
      const response = await api.post<ChallanFetchResponse>("/compliance/gst/payments/challan-history/fetch", {
        clientId: companyId,
      });
      const nextSessionId = asText(response.data?.sessionId, "");
      const nextStatus = asText(response.data?.status, "starting");
      const nextError = asText(response.data?.error, "");
      const nextWarning = asText(response.data?.warning, "");
      const nextRows = normalizeChallanRows(response.data?.rows);
      if (!nextSessionId) throw new Error("Challan fetch session was not created.");
      setSessionId(nextSessionId);
      setStatus(nextStatus);
      setMessages((current) => mergeMessages(current, response.data?.messages));
      if (nextRows.length) setRows(nextRows);
      if (nextWarning) setWarning(nextWarning);
      if (nextError) setError(nextError);
      toast.info("Original GST portal opened. Enter captcha in GST portal and login there.");
      if (nextStatus === "completed") {
        setFetching(false);
        toast.success("Challan history fetched successfully.");
        void loadSavedRows();
      } else if (nextStatus === "failed") {
        setFetching(false);
        const message = nextError || "Challan history fetch failed.";
        setError(message);
        toast.error(message);
      }
    } catch (fetchError) {
      setFetching(false);
      const message = resolveErrorMessage(fetchError, "Failed to start challan history fetch.");
      setError(message);
      toast.error(message);
    }
  }

  async function openChallanDetail(row: ChallanHistoryRow) {
    if (!companyId) {
      toast.error("Select a company first.");
      return;
    }
    if (row.details) {
      setSelectedRow(row);
      return;
    }
    setDetailLoading(true);
    try {
      const response = await api.get<ChallanDetailResponse>(
        `/compliance/gst/payments/challan-history/${companyId}/${encodeURIComponent(row.cpin)}`,
      );
      const fetchedRow = normalizeChallanRow(response.data?.row);
      setSelectedRow(fetchedRow.cpin ? fetchedRow : row);
    } catch (detailError) {
      toast.error(resolveErrorMessage(detailError, "Failed to load challan detail."));
      setSelectedRow(row);
    } finally {
      setDetailLoading(false);
    }
  }

  async function downloadChallan(row: ChallanHistoryRow, quiet = false): Promise<boolean> {
    if (!companyId) {
      if (!quiet) toast.error("Select a company first.");
      return false;
    }
    setDownloadingCpin(row.cpin);
    try {
      const response = await api.get(`/compliance/gst/payments/challan-history/${companyId}/${encodeURIComponent(row.cpin)}/download`, {
        responseType: "blob",
      });
      const fromHeader = parseDownloadFileNameFromHeader(response.headers?.["content-disposition"]);
      const defaultName = `${row.gstin || "GSTIN"}_${row.cpin}_challan.pdf`;
      downloadBlob(response.data as Blob, fromHeader || defaultName);
      if (!quiet) toast.success(`Downloaded challan ${row.cpin}.`);
      return true;
    } catch (downloadError) {
      if (!quiet) toast.error(resolveErrorMessage(downloadError, `Failed to download challan ${row.cpin}.`));
      return false;
    } finally {
      setDownloadingCpin("");
    }
  }

  async function downloadAllReports() {
    const downloadable = rows.filter((row) => row.downloadStatus === "Downloaded");
    if (!downloadable.length) {
      toast.info("No downloaded challan reports are available yet.");
      return;
    }
    setDownloadingAll(true);
    let successCount = 0;
    for (const row of downloadable) {
      // Sequential downloads keep browser download prompts stable.
      // eslint-disable-next-line no-await-in-loop
      const ok = await downloadChallan(row, true);
      if (ok) successCount += 1;
    }
    setDownloadingAll(false);
    toast.info(`Downloaded ${successCount} of ${downloadable.length} reports.`);
  }

  function toggleSort(field: SortField) {
    if (sortField !== field) {
      setSortField(field);
      setSortDirection("desc");
      return;
    }
    setSortDirection((current) => (current === "desc" ? "asc" : "desc"));
  }

  function renderSortIcon(field: SortField) {
    const active = sortField === field;
    if (!active) return <span className="ml-1 text-[10px] text-slate-400">▲▼</span>;
    return <span className="ml-1 text-[10px] text-slate-600">{sortDirection === "asc" ? "▲" : "▼"}</span>;
  }

  if (activeTab === "challan-history" && selectedRow) {
    const detail = selectedRow.details;
    return (
      <div className="space-y-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-lg font-semibold text-slate-900">GST Challan</h1>
              <p className="text-xs text-slate-500">CPIN: {selectedRow.cpin}</p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSelectedRow(null)}
                className="rounded-md border border-slate-300 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Back
              </button>
              <button
                type="button"
                onClick={() => void downloadChallan(selectedRow)}
                disabled={selectedRow.downloadStatus !== "Downloaded"}
                className={`rounded-md px-3 py-2 text-xs font-semibold text-white ${
                  selectedRow.downloadStatus === "Downloaded"
                    ? "bg-primary-600 hover:bg-primary-700"
                    : "cursor-not-allowed bg-slate-400"
                }`}
              >
                {selectedRow.downloadStatus === "Downloaded" ? "DOWNLOAD" : "DOWNLOAD UNAVAILABLE"}
              </button>
            </div>
          </div>
        </div>

        {detailLoading ? (
          <div className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-600">Loading challan detail...</div>
        ) : (
          <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <tbody>
                  <tr className="border border-slate-200 bg-slate-50">
                    <td className="px-3 py-2 font-medium text-slate-700">CPIN</td>
                    <td className="px-3 py-2 font-semibold text-slate-900">{detail?.cpin || selectedRow.cpin || "-"}</td>
                    <td className="px-3 py-2 font-medium text-slate-700">Challan Generation Date</td>
                    <td className="px-3 py-2 font-semibold text-slate-900">{detail?.challanGenerationDate || selectedRow.createdOn || "-"}</td>
                  </tr>
                  <tr className="border border-slate-200">
                    <td className="px-3 py-2 font-medium text-slate-700">Challan Expiry Date</td>
                    <td className="px-3 py-2 font-semibold text-slate-900">{detail?.challanExpiryDate || selectedRow.expiryDate || "-"}</td>
                    <td className="px-3 py-2 font-medium text-slate-700">Mode of Payment</td>
                    <td className="px-3 py-2 font-semibold text-slate-900">{detail?.modeOfPayment || selectedRow.mode || "-"}</td>
                  </tr>
                </tbody>
              </table>
            </div>

            <section>
              <h2 className="mb-2 text-base font-semibold text-slate-900">Details of Taxpayer</h2>
              <div className="overflow-x-auto">
                <table className="min-w-full text-sm">
                  <tbody>
                    <tr className="border border-slate-200 bg-slate-50">
                      <td className="px-3 py-2 font-medium text-slate-700">GSTIN/Other Id</td>
                      <td className="px-3 py-2 font-semibold text-slate-900">{detail?.taxpayer.gstin || selectedRow.gstin || "-"}</td>
                      <td className="px-3 py-2 font-medium text-slate-700">Email Address</td>
                      <td className="px-3 py-2 font-semibold text-slate-900">{detail?.taxpayer.email || "-"}</td>
                    </tr>
                    <tr className="border border-slate-200">
                      <td className="px-3 py-2 font-medium text-slate-700">Mobile Number</td>
                      <td className="px-3 py-2 font-semibold text-slate-900">{detail?.taxpayer.mobile || "-"}</td>
                      <td className="px-3 py-2 font-medium text-slate-700">Name</td>
                      <td className="px-3 py-2 font-semibold text-slate-900">{detail?.taxpayer.name || selectedRow.businessName || "-"}</td>
                    </tr>
                    <tr className="border border-slate-200 bg-slate-50">
                      <td className="px-3 py-2 font-medium text-slate-700">Address</td>
                      <td className="px-3 py-2 font-semibold text-slate-900" colSpan={3}>
                        {detail?.taxpayer.address || "-"}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>

            <section>
              <h2 className="mb-2 text-base font-semibold text-slate-900">Reason for Challan</h2>
              <div className="rounded border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-semibold text-slate-900">
                {detail?.reason || selectedRow.challanReason || "-"}
              </div>
            </section>

            <section>
              <h2 className="mb-2 text-base font-semibold text-slate-900">Details of Deposit</h2>
              <div className="overflow-x-auto border border-slate-200">
                <table className="min-w-[760px] w-full text-sm">
                  <thead className="bg-slate-100">
                    <tr>
                      <th className="border border-slate-200 px-2 py-2 text-left font-semibold text-slate-900">Head</th>
                      <th className="border border-slate-200 px-2 py-2 text-right font-semibold text-slate-900">Tax (&#8377;)</th>
                      <th className="border border-slate-200 px-2 py-2 text-right font-semibold text-slate-900">Interest (&#8377;)</th>
                      <th className="border border-slate-200 px-2 py-2 text-right font-semibold text-slate-900">Penalty (&#8377;)</th>
                      <th className="border border-slate-200 px-2 py-2 text-right font-semibold text-slate-900">Fees (&#8377;)</th>
                      <th className="border border-slate-200 px-2 py-2 text-right font-semibold text-slate-900">Other (&#8377;)</th>
                      <th className="border border-slate-200 px-2 py-2 text-right font-semibold text-slate-900">Total (&#8377;)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(detail?.depositDetails || []).length ? (
                      detail?.depositDetails.map((depositRow, index) => (
                        <tr key={`${depositRow.head}-${index}`} className="even:bg-slate-50">
                          <td className="border border-slate-200 px-2 py-2 font-semibold text-slate-900">{depositRow.head || "-"}</td>
                          <td className="border border-slate-200 px-2 py-2 text-right font-semibold text-slate-900">{depositRow.tax || "-"}</td>
                          <td className="border border-slate-200 px-2 py-2 text-right font-semibold text-slate-900">{depositRow.interest || "-"}</td>
                          <td className="border border-slate-200 px-2 py-2 text-right font-semibold text-slate-900">{depositRow.penalty || "-"}</td>
                          <td className="border border-slate-200 px-2 py-2 text-right font-semibold text-slate-900">{depositRow.fees || "-"}</td>
                          <td className="border border-slate-200 px-2 py-2 text-right font-semibold text-slate-900">{depositRow.other || "-"}</td>
                          <td className="border border-slate-200 px-2 py-2 text-right font-semibold text-slate-900">{depositRow.total || "-"}</td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td colSpan={7} className="border border-slate-200 px-2 py-4 text-center text-xs text-slate-500">
                          Deposit breakup is not available in saved data.
                        </td>
                      </tr>
                    )}
                    <tr className="bg-slate-50">
                      <td className="border border-slate-200 px-2 py-2 font-semibold text-slate-900" colSpan={2}>
                        Total Challan Amount
                      </td>
                      <td className="border border-slate-200 px-2 py-2 font-semibold text-slate-900" colSpan={5}>
                        {detail?.totalChallanAmount || selectedRow.amount || "-"}
                      </td>
                    </tr>
                    <tr>
                      <td className="border border-slate-200 px-2 py-2 font-semibold text-slate-900" colSpan={2}>
                        Total Challan Amount in Words
                      </td>
                      <td className="border border-slate-200 px-2 py-2 font-semibold text-slate-900" colSpan={5}>
                        {detail?.totalChallanAmountInWords || "-"}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <h1 className="text-lg font-semibold text-slate-900">Challan Payment</h1>
        <p className="text-xs text-slate-500">
          {automationMode === "portal_window"
            ? "GST Portal challan payment automation and challan history."
            : "GST Portal challan payment automation with in-app captcha panel and background workflow."}
        </p>

        <div className="mt-3 max-w-xs">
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

        <div className="mt-4 inline-flex rounded-md border border-slate-200 bg-slate-50 p-1">
          <button
            type="button"
            className="rounded-md bg-white px-3 py-1.5 text-xs font-semibold text-slate-900 shadow-sm"
            aria-current={activeTab === "challan-history"}
          >
            Challan History
          </button>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void startFetch()}
            disabled={!companyId || fetching || captchaBusy}
            className={`rounded-md px-3 py-2 text-xs font-semibold text-white ${
              !companyId || fetching || captchaBusy ? "cursor-not-allowed bg-slate-400" : "bg-primary-600 hover:bg-primary-700"
            }`}
          >
            {fetching
              ? "Fetching..."
              : captchaBusy
                ? "Processing..."
                : automationMode === "in_app_captcha" && !captchaSessionId
                  ? "Load Captcha"
                  : "Search / Fetch"}
          </button>
          <button
            type="button"
            onClick={() => void loadSavedRows()}
            disabled={!companyId || loading}
            className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {loading ? "Refreshing..." : "Refresh Saved Data"}
          </button>
          <button
            type="button"
            onClick={() => void downloadAllReports()}
            disabled={!rows.some((row) => row.downloadStatus === "Downloaded") || downloadingAll}
            className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {downloadingAll ? "Downloading..." : "Download All Reports"}
          </button>
        </div>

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
                    disabled={fetching || captchaBusy || !captchaSessionId || !captchaInput.trim()}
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
                className="inline-flex h-7 items-center rounded border border-slate-300 bg-white px-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                Logs
              </button>
            </div>
            {showLogs ? (
              <div className="absolute right-2 bottom-10 z-20 w-[320px] max-w-[calc(100vw-40px)] rounded-md border border-slate-300 bg-white p-2 shadow-lg">
                <div className="max-h-48 overflow-y-auto rounded border border-slate-200 bg-slate-50 p-2">
                  {messages.length ? (
                    messages.map((line, index) => (
                      <p key={`${index}-${line}`} className="mb-1 text-[11px] leading-4 text-slate-700 last:mb-0">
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
            <p className="text-base font-semibold text-slate-900">Challan History</p>
            <p className="text-xs text-slate-500">
              Status: <span className="font-medium">{status || "idle"}</span>
            </p>
            <p className="text-[11px] text-slate-500">Click CPIN to open challan details and download report.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search by CPIN"
              className="h-9 w-44 border border-slate-300 bg-white px-2 text-xs text-slate-700 outline-none focus:border-primary-500"
              aria-label="Search by CPIN"
            />
            <select
              value={depositStatusFilter}
              onChange={(event) => setDepositStatusFilter(event.target.value as (typeof DEPOSIT_STATUS_FILTERS)[number])}
              className="h-9 border border-slate-300 bg-white px-2 text-xs text-slate-700 outline-none focus:border-primary-500"
              aria-label="Filter by deposit status"
            >
              {DEPOSIT_STATUS_FILTERS.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[1120px] border-collapse text-sm">
            <thead>
              <tr className="bg-slate-100">
                <th className="border border-slate-200 px-3 py-3 text-left font-semibold text-slate-900">
                  <button type="button" onClick={() => toggleSort("cpin")} className="inline-flex items-center">
                    CPIN
                    {renderSortIcon("cpin")}
                  </button>
                </th>
                <th className="border border-slate-200 px-3 py-3 text-left font-semibold text-slate-900">Created On</th>
                <th className="border border-slate-200 px-3 py-3 text-right font-semibold text-slate-900">
                  <button type="button" onClick={() => toggleSort("amount")} className="inline-flex items-center">
                    Amount (&#8377;)
                    {renderSortIcon("amount")}
                  </button>
                </th>
                <th className="border border-slate-200 px-3 py-3 text-left font-semibold text-slate-900">Mode</th>
                <th className="border border-slate-200 px-3 py-3 text-left font-semibold text-slate-900">Expiry Date</th>
                <th className="border border-slate-200 px-3 py-3 text-left font-semibold text-slate-900">
                  <button type="button" onClick={() => toggleSort("depositDate")} className="inline-flex items-center">
                    Deposit Date
                    {renderSortIcon("depositDate")}
                  </button>
                </th>
                <th className="border border-slate-200 px-3 py-3 text-center font-semibold text-slate-900">Deposit Status</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={7} className="border border-slate-200 px-3 py-8 text-center text-xs text-slate-500">
                    Loading saved challan history...
                  </td>
                </tr>
              ) : visibleRows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="border border-slate-200 px-3 py-8 text-center text-xs text-slate-500">
                    No challan history records found.
                  </td>
                </tr>
              ) : (
                visibleRows.map((row, index) => (
                  <tr key={`${row.clientId}-${row.cpin}`} className={index % 2 === 0 ? "bg-white hover:bg-blue-50/40" : "bg-slate-100/70 hover:bg-blue-50/40"}>
                    <td className="whitespace-nowrap border border-slate-200 px-3 py-3">
                      <button
                        type="button"
                        onClick={() => void openChallanDetail(row)}
                        className="font-semibold text-blue-700 underline-offset-2 hover:underline"
                      >
                        {row.cpin}
                      </button>
                    </td>
                    <td className="whitespace-nowrap border border-slate-200 px-3 py-3 font-semibold text-slate-900">{row.createdOn || "-"}</td>
                    <td className="whitespace-nowrap border border-slate-200 px-3 py-3 text-right font-semibold text-slate-900">{row.amount || "-"}</td>
                    <td className="whitespace-nowrap border border-slate-200 px-3 py-3 font-semibold text-slate-900">{row.mode || "-"}</td>
                    <td className="whitespace-nowrap border border-slate-200 px-3 py-3 font-semibold text-slate-900">{row.expiryDate || "-"}</td>
                    <td className="whitespace-nowrap border border-slate-200 px-3 py-3 font-semibold text-slate-900">{row.depositDate || "-"}</td>
                    <td className="border border-slate-200 px-3 py-3 text-center font-semibold text-slate-900">{row.depositStatus || "-"}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-4 py-3 text-xs text-slate-600">
          <p className="text-xs text-slate-500">
            Showing {startRow}-{endRow} of {filteredRows.length} challans
          </p>
        </div>
      </div>
    </div>
  );
}

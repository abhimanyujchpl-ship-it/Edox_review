import type { ReactNode } from "react";
import { useEffect, useMemo, useState } from "react";
import { Link2, Save } from "lucide-react";

import api from "../../../lib/api";

type TabKey = "login" | "fetch" | "logs";
type LoginType = "PAN" | "TAN";
type TracesStatus =
  | "NOT_STARTED"
  | "OPENING_BROWSER"
  | "CAPTCHA_READY"
  | "CAPTCHA_REQUIRED"
  | "WAITING_FOR_MANUAL_LOGIN"
  | "CONNECTED"
  | "FETCHING"
  | "DATA_FETCHED"
  | "FAILED"
  | "SESSION_EXPIRED";

type Company = {
  id: number;
  display_name: string;
  tally_company_name: string;
  is_active: boolean;
};

type License = {
  id: number;
  license_name: string;
  owner_username: string | null;
  is_active: boolean;
};

type ConnectorResponse = {
  status: TracesStatus | string;
  message: string;
  sessionId?: string | null;
  captchaImage?: string | null;
  step?: string | null;
  details?: string | null;
  hint?: string | null;
  debugScreenshot?: string | null;
  debug?: Record<string, unknown> | null;
};

type TracesDataRow = {
  id: number;
  loginType: string;
  identifier?: string | null;
  dataType: string;
  financialYear: string | null;
  quarter: string | null;
  payload: {
    records?: unknown[];
    meta?: Record<string, unknown>;
  };
  createdAt: string | null;
};

type ConnectorLogRow = {
  id: number;
  status: string;
  message: string | null;
  createdAt: string | null;
};

const SELECTED_COMPANY_KEY = "selected_company_id";
const SELECTED_COMPANY_EVENT = "selected-company-id-change";
const TABS: Array<{ key: TabKey; label: string }> = [
  { key: "login", label: "Login" },
  { key: "fetch", label: "Fetch Data" },
  { key: "logs", label: "Logs" },
];

const LOGIN_OPTIONS: Array<{ key: LoginType; label: string }> = [
  { key: "PAN", label: "Login through PAN" },
  { key: "TAN", label: "Login through TAN" },
];

const DATA_TYPES = [
  { value: "statement_status", label: "Challan / Statement Status" },
  { value: "tds_tcs_details", label: "TDS/TCS details" },
  { value: "form26as", label: "Form 26AS / taxpayer data" },
];

const FY_OPTIONS = ["2025-26", "2024-25", "2023-24", "2022-23"];
const QUARTER_OPTIONS = ["Q1", "Q2", "Q3", "Q4"];

function getStoredCompanyId(): number | null {
  const raw = localStorage.getItem(SELECTED_COMPANY_KEY);
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function normalizeStatus(status?: string): TracesStatus {
  const s = (status || "").toUpperCase().trim();
  if (s === "CONNECTED") return "CONNECTED";
  if (s === "OPENING_BROWSER") return "OPENING_BROWSER";
  if (s === "CAPTCHA_READY") return "CAPTCHA_READY";
  if (s === "CAPTCHA_REQUIRED") return "CAPTCHA_REQUIRED";
  if (s === "WAITING_FOR_MANUAL_LOGIN") return "WAITING_FOR_MANUAL_LOGIN";
  if (s === "FETCHING") return "FETCHING";
  if (s === "DATA_FETCHED") return "DATA_FETCHED";
  if (s === "FAILED") return "FAILED";
  if (s === "SESSION_EXPIRED") return "SESSION_EXPIRED";
  return "NOT_STARTED";
}

function getStatusBadgeClasses(status: TracesStatus) {
  switch (status) {
    case "CONNECTED":
    case "DATA_FETCHED":
      return "bg-emerald-100 text-emerald-700";
    case "OPENING_BROWSER":
    case "FETCHING":
      return "bg-blue-100 text-blue-700";
    case "CAPTCHA_READY":
    case "CAPTCHA_REQUIRED":
    case "WAITING_FOR_MANUAL_LOGIN":
      return "bg-amber-100 text-amber-700";
    case "SESSION_EXPIRED":
    case "FAILED":
      return "bg-red-100 text-red-700";
    default:
      return "bg-slate-100 text-slate-600";
  }
}

function formatStatusLabel(status: TracesStatus) {
  return status.replace(/_/g, " ");
}

function getResponseString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export default function TracesPage() {
  const [activeTab, setActiveTab] = useState<TabKey>("login");
  const [loginType, setLoginType] = useState<LoginType>("PAN");
  const [selectedCompanyId, setSelectedCompanyId] = useState<number | null>(getStoredCompanyId());
  const [companies, setCompanies] = useState<Company[]>([]);
  const [license, setLicense] = useState<License | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [errorStep, setErrorStep] = useState("");
  const [errorDetails, setErrorDetails] = useState("");
  const [errorHint, setErrorHint] = useState("");
  const [errorScreenshot, setErrorScreenshot] = useState("");

  const [status, setStatus] = useState<TracesStatus>("NOT_STARTED");
  const [statusMessage, setStatusMessage] = useState("Not started.");
  const [pan, setPan] = useState("");
  const [tan, setTan] = useState("");
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [captchaImage, setCaptchaImage] = useState<string | null>(null);
  const [captchaText, setCaptchaText] = useState("");
  const [dataType, setDataType] = useState("statement_status");
  const [financialYear, setFinancialYear] = useState("");
  const [quarter, setQuarter] = useState("");
  const [tableQuery, setTableQuery] = useState("");

  const [dataRows, setDataRows] = useState<TracesDataRow[]>([]);
  const [logRows, setLogRows] = useState<ConnectorLogRow[]>([]);

  const selectedCompany = useMemo(
    () => companies.find((company) => company.id === selectedCompanyId) || null,
    [companies, selectedCompanyId]
  );

  const latestRecord = dataRows[0] || null;
  const latestPayloadRecords = useMemo(() => {
    const rows = latestRecord?.payload?.records;
    return Array.isArray(rows) ? rows : [];
  }, [latestRecord]);

  const dynamicColumns = useMemo(() => {
    const keys = new Set<string>();
    latestPayloadRecords.forEach((row) => {
      if (row && typeof row === "object" && !Array.isArray(row)) {
        Object.keys(row as Record<string, unknown>).forEach((k) => keys.add(k));
      }
    });
    return Array.from(keys);
  }, [latestPayloadRecords]);

  const filteredRows = useMemo(() => {
    const q = tableQuery.trim().toLowerCase();
    if (!q) return latestPayloadRecords;
    return latestPayloadRecords.filter((row) => JSON.stringify(row).toLowerCase().includes(q));
  }, [latestPayloadRecords, tableQuery]);

  const canUseFetch = status === "CONNECTED" || status === "DATA_FETCHED";

  function clearErrorMeta() {
    setErrorStep("");
    setErrorDetails("");
    setErrorHint("");
    setErrorScreenshot("");
  }

  function applyErrorMeta(response?: ConnectorResponse | null) {
    setErrorStep(getResponseString(response?.step));
    setErrorDetails(getResponseString(response?.details));
    setErrorHint(getResponseString(response?.hint));
    setErrorScreenshot(getResponseString(response?.debugScreenshot));
  }

  useEffect(() => {
    function onCompanyChange(event: Event) {
      const detail = (event as CustomEvent<{ companyId: number | null }>).detail;
      setSelectedCompanyId(detail?.companyId ?? getStoredCompanyId());
    }
    window.addEventListener(SELECTED_COMPANY_EVENT, onCompanyChange as EventListener);
    return () => window.removeEventListener(SELECTED_COMPANY_EVENT, onCompanyChange as EventListener);
  }, []);

  useEffect(() => {
    async function loadWorkspace() {
      setLoading(true);
      try {
        const [companiesRes, licenseRes] = await Promise.all([
          api.get<Company[]>("/companies"),
          api.get<License>("/companies/license"),
        ]);
        setCompanies(companiesRes.data || []);
        setLicense(licenseRes.data || null);
      } catch {
        setError("Could not load client or license context.");
      } finally {
        setLoading(false);
      }
    }
    loadWorkspace();
  }, []);

  useEffect(() => {
    if (!selectedCompanyId) {
      setDataRows([]);
      setLogRows([]);
      setStatus("NOT_STARTED");
      setStatusMessage("Select a client from the top-right selector.");
      return;
    }

    async function refreshConnectorData() {
      try {
        const [dataRes, logsRes, statusRes] = await Promise.all([
          api.get<TracesDataRow[]>(`/external-connectors/traces/data?clientId=${selectedCompanyId}`),
          api.get<ConnectorLogRow[]>(`/external-connectors/traces/logs?clientId=${selectedCompanyId}`),
          api.get<ConnectorResponse>(`/external-connectors/traces/credential-status?clientId=${selectedCompanyId}`),
        ]);
        setDataRows(dataRes.data || []);
        setLogRows(logsRes.data || []);
        setStatus(normalizeStatus(statusRes.data?.status));
        setStatusMessage(statusRes.data?.message || "Not started.");
      } catch {
        setError("Could not load TRACES connector data.");
      }
    }

    refreshConnectorData();
  }, [selectedCompanyId]);

  async function openTracesLogin() {
    if (!selectedCompanyId) {
      setError("Select a client from the top-right selector.");
      return;
    }
    const identifier = (loginType === "PAN" ? pan : tan).trim().toUpperCase();
    if (!identifier) {
      setError(loginType === "PAN" ? "PAN is required." : "TAN / User ID is required.");
      return;
    }

    setStatus("OPENING_BROWSER");
    setStatusMessage("Opening TRACES browser session...");
    setError("");
    clearErrorMeta();
    try {
      const response = await api.post<ConnectorResponse>("/external-connectors/traces/session", {
        clientId: selectedCompanyId,
        loginType,
        identifier,
      });
      const nextStatus = normalizeStatus(response.data.status);
      setStatus(nextStatus);
      setStatusMessage(response.data.message);
      setSessionId(response.data.sessionId || null);
      setCaptchaImage(response.data.captchaImage || null);
      applyErrorMeta(response.data);
      if (nextStatus === "CAPTCHA_READY") {
        setStatusMessage("CAPTCHA is ready. Enter CAPTCHA below to continue.");
      }
    } catch (err: unknown) {
      const statusCode = (err as { response?: { status?: number } })?.response?.status;
      const detail = (err as { response?: { data?: ConnectorResponse & { detail?: string } } })?.response?.data;
      const hint = getResponseString(detail?.hint) || getResponseString(detail?.debug?.hint) || "TRACES browser session could not be started. Please check Playwright setup.";
      setStatus("FAILED");
      if (statusCode === 404) {
        const routeMsg = "TRACES API route is not registered. Please check backend router registration.";
        setStatusMessage(routeMsg);
        setError(routeMsg);
        clearErrorMeta();
      } else {
        setStatusMessage(getResponseString(detail?.message) || hint);
        setError(getResponseString(detail?.detail) || getResponseString(detail?.details) || getResponseString(detail?.message) || hint);
        applyErrorMeta(detail);
      }
      setCaptchaImage(null);
    }
  }

  async function checkConnection() {
    if (!sessionId) return;
    setStatus("WAITING_FOR_MANUAL_LOGIN");
    clearErrorMeta();
    try {
      const response = await api.post<ConnectorResponse>("/external-connectors/traces/check-connection", { sessionId });
      const nextStatus = normalizeStatus(response.data.status);
      setStatus(nextStatus);
      setStatusMessage(response.data.message);
      applyErrorMeta(response.data);
      if (nextStatus === "CONNECTED") setActiveTab("fetch");
    } catch (err: unknown) {
      const statusCode = (err as { response?: { status?: number } })?.response?.status;
      const detail = (err as { response?: { data?: ConnectorResponse & { detail?: string } } })?.response?.data;
      setStatus("FAILED");
      if (statusCode === 404) {
        setError("TRACES API route is not registered. Please check backend router registration.");
        clearErrorMeta();
      } else {
        setError(detail?.detail || detail?.details || detail?.message || "Connection check failed.");
        applyErrorMeta(detail);
      }
    }
  }

  async function submitCaptcha() {
    if (!sessionId || !captchaText.trim()) {
      setError("Enter CAPTCHA before submitting.");
      return;
    }
    setError("");
    clearErrorMeta();
    try {
      const response = await api.post<ConnectorResponse>("/external-connectors/traces/authenticate", {
        sessionId,
        captcha: captchaText.trim(),
      });
      const nextStatus = normalizeStatus(response.data.status);
      setStatus(nextStatus);
      setStatusMessage(response.data.message);
      applyErrorMeta(response.data);
      if (response.data.captchaImage) {
        setCaptchaImage(response.data.captchaImage);
      }
      if (nextStatus === "CONNECTED") {
        setCaptchaText("");
        setActiveTab("fetch");
      }
    } catch (err: unknown) {
      const statusCode = (err as { response?: { status?: number } })?.response?.status;
      const detail = (err as { response?: { data?: ConnectorResponse & { detail?: string } } })?.response?.data;
      setStatus("FAILED");
      if (statusCode === 404) {
        setError("TRACES API route is not registered. Please check backend router registration.");
        clearErrorMeta();
      } else {
        setError(detail?.detail || detail?.details || detail?.message || "CAPTCHA submit failed.");
        applyErrorMeta(detail);
      }
    }
  }

  async function refreshCaptcha() {
    if (!sessionId) return;
    setError("");
    clearErrorMeta();
    try {
      const response = await api.post<ConnectorResponse>("/external-connectors/traces/refresh-captcha", { sessionId });
      setStatus(normalizeStatus(response.data.status));
      setStatusMessage(response.data.message);
      setCaptchaImage(response.data.captchaImage || null);
      applyErrorMeta(response.data);
    } catch (err: unknown) {
      const statusCode = (err as { response?: { status?: number } })?.response?.status;
      const detail = (err as { response?: { data?: ConnectorResponse & { detail?: string } } })?.response?.data;
      if (statusCode === 404) {
        setError("TRACES API route is not registered. Please check backend router registration.");
        clearErrorMeta();
      } else {
        setError(detail?.detail || detail?.details || detail?.message || "CAPTCHA refresh failed.");
        applyErrorMeta(detail);
      }
    }
  }

  async function cancelSession() {
    if (!sessionId) return;
    await api.post("/external-connectors/traces/cancel-session", { sessionId });
    setSessionId(null);
    setStatus("NOT_STARTED");
    setStatusMessage("Not started.");
    setCaptchaImage(null);
    setCaptchaText("");
    clearErrorMeta();
  }

  async function fetchData() {
    if (!selectedCompanyId || !sessionId) return;
    setStatus("FETCHING");
    setStatusMessage("Fetching data from TRACES...");
    setError("");
    clearErrorMeta();
    try {
      const response = await api.post<ConnectorResponse>("/external-connectors/traces/fetch", {
        sessionId,
        clientId: selectedCompanyId,
        loginType,
        dataType,
        financialYear: financialYear || null,
        quarter: quarter || null,
      });
      setStatus(normalizeStatus(response.data.status));
      setStatusMessage(response.data.message);
      applyErrorMeta(response.data);
      const [dataRes, logsRes] = await Promise.all([
        api.get<TracesDataRow[]>(`/external-connectors/traces/data?clientId=${selectedCompanyId}`),
        api.get<ConnectorLogRow[]>(`/external-connectors/traces/logs?clientId=${selectedCompanyId}`),
      ]);
      setDataRows(dataRes.data || []);
      setLogRows(logsRes.data || []);
    } catch (err: unknown) {
      const statusCode = (err as { response?: { status?: number } })?.response?.status;
      const detail = (err as { response?: { data?: ConnectorResponse & { detail?: string } } })?.response?.data;
      setStatus("FAILED");
      if (statusCode === 404) {
        const routeMsg = "TRACES API route is not registered. Please check backend router registration.";
        setStatusMessage(routeMsg);
        setError(routeMsg);
        clearErrorMeta();
      } else {
        setStatusMessage(detail?.message || "Fetch failed.");
        setError(detail?.detail || detail?.details || detail?.message || "Fetch failed.");
        applyErrorMeta(detail);
      }
    }
  }

  async function exportRows(format: "xlsx" | "csv") {
    const recordId = dataRows[0]?.id;
    if (!recordId) return;
    const res = await api.get(`/external-connectors/traces/export/${recordId}?format=${format}`, { responseType: "blob" });
    const blob = new Blob([res.data], {
      type: format === "xlsx" ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : "text/csv",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `traces-${recordId}.${format}`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-4 max-w-7xl">
      <div className="flex items-start gap-2.5">
        <Link2 className="w-5 h-5 text-slate-700 mt-0.5" />
        <div>
          <h1 className="text-xl font-bold text-slate-900">TRACES</h1>
          <p className="text-sm text-slate-500">
            Connect to TRACES using a secure browser session. Complete password on TRACES and enter CAPTCHA in Edox.
          </p>
        </div>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-xs text-red-700 space-y-1">
          <div>{error}</div>
          {errorStep && <div><span className="font-semibold">Step:</span> {errorStep}</div>}
          {errorDetails && <div><span className="font-semibold">Details:</span> {errorDetails}</div>}
          {errorHint && <div><span className="font-semibold">Hint:</span> {errorHint}</div>}
          {errorScreenshot && <div><span className="font-semibold">Debug screenshot:</span> {errorScreenshot}</div>}
        </div>
      )}

      <div className="bg-white rounded-xl border border-slate-200 p-4">
        <div className="grid sm:grid-cols-4 gap-3 text-xs">
          <div>
            <p className="text-slate-500">Client</p>
            <p className="text-sm font-semibold text-slate-800">{loading ? "Loading..." : selectedCompany?.display_name || "No client selected"}</p>
          </div>
          <div>
            <p className="text-slate-500">License</p>
            <p className="text-sm font-semibold text-slate-800">{license?.license_name || "-"}</p>
          </div>
          <div>
            <p className="text-slate-500">Status</p>
            <span className={`inline-flex mt-1 px-2.5 py-1 rounded-full text-[11px] font-medium ${getStatusBadgeClasses(status)}`}>
              {formatStatusLabel(status)}
            </span>
          </div>
          <div>
            <p className="text-slate-500">Last Fetched</p>
            <p className="text-sm font-semibold text-slate-800">{latestRecord?.createdAt ? new Date(latestRecord.createdAt).toLocaleString() : "-"}</p>
          </div>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200">
        <div className="border-b border-slate-100 px-3 py-2 flex flex-wrap gap-2">
          {TABS.map((tab) => (
            <button
              key={tab.key}
              onClick={() => setActiveTab(tab.key)}
              disabled={tab.key === "fetch" && !canUseFetch}
              className={`h-8 px-3 rounded-lg text-xs font-medium transition ${
                activeTab === tab.key ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
              } disabled:opacity-50 disabled:cursor-not-allowed`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="p-3">
          {activeTab === "login" && (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2">
                {LOGIN_OPTIONS.map((option) => (
                  <button
                    key={option.key}
                    onClick={() => setLoginType(option.key)}
                    className={`h-8 px-3 rounded-lg text-xs font-medium transition ${
                      loginType === option.key ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>

              <div className="rounded-lg border border-slate-200 p-4 space-y-4">
                {loginType === "PAN" ? (
                  <Field label="PAN">
                    <input value={pan} onChange={(e) => setPan(e.target.value.toUpperCase())} className={inputClass} placeholder="Enter PAN" />
                  </Field>
                ) : (
                  <Field label="TAN / User ID">
                    <input value={tan} onChange={(e) => setTan(e.target.value.toUpperCase())} className={inputClass} placeholder="Enter TAN or User ID" />
                  </Field>
                )}

                <button onClick={openTracesLogin} className="h-9 px-4 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700 transition">
                  Start Session
                </button>
                {status === "FAILED" && (
                  <button onClick={openTracesLogin} className="h-9 px-4 rounded-lg border border-slate-200 text-xs font-medium hover:bg-slate-50 transition">
                    Retry Session
                  </button>
                )}

                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-3 text-xs text-slate-600">{statusMessage}</div>

                {sessionId && captchaImage && (
                  <div className="rounded-lg border border-slate-200 p-3">
                    <div className="grid gap-3 md:grid-cols-[260px_1fr_auto] md:items-end">
                      <div>
                        <label className="block text-[10px] font-medium text-slate-500 mb-1">Verification Code</label>
                        <div className="flex h-20 w-[260px] items-center justify-center rounded-md border border-slate-200 bg-white px-2">
                          <img src={captchaImage} alt="TRACES CAPTCHA" className="h-auto max-h-16 w-full object-contain" />
                        </div>
                      </div>
                      <div>
                        <label className="block text-[10px] font-medium text-slate-500 mb-1">Enter CAPTCHA</label>
                        <input
                          value={captchaText}
                          onChange={(event) => setCaptchaText(event.target.value)}
                          placeholder="Enter CAPTCHA"
                          className={inputClass}
                        />
                      </div>
                      <button onClick={refreshCaptcha} className="h-9 px-4 rounded-lg border border-slate-200 text-xs font-medium hover:bg-slate-50 transition">
                        Refresh CAPTCHA
                      </button>
                    </div>
                    <div className="mt-3 flex gap-2">
                      <button onClick={submitCaptcha} className="h-9 px-4 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700 transition">
                        Submit CAPTCHA
                      </button>
                      <button onClick={checkConnection} className="h-9 px-4 rounded-lg border border-slate-200 text-xs font-medium hover:bg-slate-50 transition">
                        Check Connection
                      </button>
                    </div>
                  </div>
                )}

                {sessionId && (
                  <div className="flex gap-2">
                    <button onClick={cancelSession} className="h-9 px-4 rounded-lg border border-slate-200 text-xs font-medium hover:bg-slate-50 transition">
                      Cancel Session
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === "fetch" && (
            <div className="space-y-3">
              <div className="grid sm:grid-cols-4 gap-3 items-end">
                <Field label="Data Type">
                  <select value={dataType} onChange={(e) => setDataType(e.target.value)} className={inputClass}>
                    {DATA_TYPES.map((item) => (
                      <option key={item.value} value={item.value}>{item.label}</option>
                    ))}
                  </select>
                </Field>
                <Field label="Financial Year">
                  <select value={financialYear} onChange={(e) => setFinancialYear(e.target.value)} className={inputClass}>
                    <option value="">Select FY</option>
                    {FY_OPTIONS.map((item) => (
                      <option key={item} value={item}>{item}</option>
                    ))}
                  </select>
                </Field>
                <Field label="Quarter">
                  <select value={quarter} onChange={(e) => setQuarter(e.target.value)} className={inputClass}>
                    <option value="">Select Quarter</option>
                    {QUARTER_OPTIONS.map((item) => (
                      <option key={item} value={item}>{item}</option>
                    ))}
                  </select>
                </Field>
                <button onClick={fetchData} disabled={!canUseFetch} className="h-9 px-4 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700 transition disabled:opacity-50">
                  Fetch Data
                </button>
              </div>

              <div className="bg-white rounded-lg border border-slate-200 p-3 text-xs text-slate-600">
                <div>Client: <span className="font-semibold text-slate-800">{selectedCompany?.display_name || "-"}</span></div>
                <div>Login type: <span className="font-semibold text-slate-800">{latestRecord?.loginType || loginType}</span></div>
                <div>Identifier: <span className="font-semibold text-slate-800">{latestRecord?.identifier || (loginType === "PAN" ? pan : tan) || "-"}</span></div>
                <div>Data type: <span className="font-semibold text-slate-800">{latestRecord?.dataType || dataType}</span></div>
              </div>

              <div className="flex gap-2">
                <button onClick={() => exportRows("xlsx")} disabled={dataRows.length === 0} className="h-9 px-4 rounded-lg border border-slate-200 text-xs font-medium hover:bg-slate-50 transition disabled:opacity-50 flex items-center gap-1.5">
                  <Save className="w-3.5 h-3.5" />Export Excel
                </button>
                <button onClick={() => exportRows("csv")} disabled={dataRows.length === 0} className="h-9 px-4 rounded-lg border border-slate-200 text-xs font-medium hover:bg-slate-50 transition disabled:opacity-50">Export CSV</button>
              </div>

              <TableWrapper loading={loading} rowCount={filteredRows.length} emptyText="No records to display.">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 text-slate-500">
                      {dynamicColumns.map((col) => <th key={col} className="text-left py-2 px-3 font-semibold">{col}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRows.slice(0, 100).map((row, idx) => (
                      <tr key={idx} className="border-b border-slate-50 hover:bg-slate-50/70">
                        {dynamicColumns.map((col) => (
                          <td key={`${idx}-${col}`} className="py-2 px-3 text-slate-600">{String((row as Record<string, unknown>)?.[col] ?? "-")}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrapper>

              <details className="mt-2 text-xs text-slate-600">
                <summary className="cursor-pointer font-medium">Technical details (raw JSON)</summary>
                <pre className="mt-2 overflow-auto rounded bg-slate-100 p-2 text-[11px]">{JSON.stringify(latestRecord?.payload || {}, null, 2)}</pre>
              </details>
            </div>
          )}

          {activeTab === "logs" && (
            <TableWrapper loading={loading} rowCount={logRows.length} emptyText="No connector logs available yet.">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-50 text-slate-500">
                    <th className="text-left py-2 px-3 font-semibold">Status</th>
                    <th className="text-left py-2 px-3 font-semibold">Message</th>
                    <th className="text-left py-2 px-3 font-semibold">Created At</th>
                  </tr>
                </thead>
                <tbody>
                  {logRows.map((row) => (
                    <tr key={row.id} className="border-b border-slate-50 hover:bg-slate-50/70">
                      <td className="py-2 px-3">
                        <span className={`inline-flex px-2.5 py-1 rounded-full text-[11px] font-medium ${getStatusBadgeClasses(normalizeStatus(row.status))}`}>
                          {formatStatusLabel(normalizeStatus(row.status))}
                        </span>
                      </td>
                      <td className="py-2 px-3 text-slate-600">{row.message || "-"}</td>
                      <td className="py-2 px-3 text-slate-600">{row.createdAt ? new Date(row.createdAt).toLocaleString() : "-"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrapper>
          )}
        </div>
      </div>
    </div>
  );
}

function TableWrapper({ loading, rowCount, emptyText, children }: { loading: boolean; rowCount: number; emptyText: string; children: ReactNode }) {
  if (loading) return <div className="bg-white rounded-lg border border-slate-200 p-6 text-center text-xs text-slate-400">Loading...</div>;
  if (rowCount === 0) return <div className="bg-white rounded-lg border border-slate-200 p-6 text-center text-xs text-slate-400">{emptyText}</div>;
  return <div className="rounded-lg border border-slate-200 overflow-x-auto">{children}</div>;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <label className="block text-[10px] font-medium text-slate-500 mb-1">{label}</label>
      {children}
    </div>
  );
}

const inputClass = "w-full h-9 px-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-primary-500";

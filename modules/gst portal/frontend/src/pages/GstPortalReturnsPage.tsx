import { useEffect, useState } from "react";

import api from "../../../../../platform/frontend/src/lib/api";
import { useToast } from "../../../../../platform/frontend/src/contexts/ToastContext";

type WorkspaceFinancialYear = {
  id: number;
  name: string;
  fy_year: string;
  start_date: string;
  end_date: string;
  is_active: boolean;
};

type ReturnType = "ALL" | "GSTR1" | "GSTR2B" | "GSTR3B";

type GstPortalCredentials = {
  username: string;
  password: string;
  updatedAt: string;
};

type Company = {
  id: number;
  display_name: string;
  gstin?: string | null;
};

type CompanyGstin = {
  id: number;
  gstin: string;
  is_active: boolean;
};

type AutomationRun = {
  id: string;
  status: string;
  progress: number;
  messages: string[];
  downloaded_files: string[];
  download_records?: DownloadRecord[];
  tracker?: AutomationTracker;
  company_name: string;
  financial_year: string;
  return_type: string;
  error?: string;
  created_at: string;
  updated_at: string;
};

type DownloadRecord = {
  quarter: string;
  month: string;
  return_type: string;
  format: string;
  status: string;
  file_path: string;
  file_name: string;
  download_date: string;
  message?: string;
};

type AutomationTracker = {
  current_quarter?: string;
  current_month?: string;
  current_return_type?: string;
  downloaded_files_count?: number;
  failed_downloads_count?: number;
};

type HistoryRow = DownloadRecord & {
  run_id: string;
  financial_year: string;
  created_at: string;
};

const GST_PORTAL_CREDENTIALS_KEY = "gst_portal_login_credentials";
const SELECTED_COMPANY_KEY = "selected_company_id";
const RETURN_TYPES: ReturnType[] = ["ALL", "GSTR1", "GSTR2B", "GSTR3B"];

function getSelectedCompanyId(): number | null {
  const raw = localStorage.getItem(SELECTED_COMPANY_KEY);
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function readGstPortalCredentials(): GstPortalCredentials | null {
  try {
    const raw = localStorage.getItem(GST_PORTAL_CREDENTIALS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<GstPortalCredentials>;
    if (!parsed.username || !parsed.password) return null;
    return {
      username: String(parsed.username),
      password: String(parsed.password),
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : "",
    };
  } catch {
    return null;
  }
}

function fileNameFromPath(filePath: string): string {
  return filePath.split(/[\\/]/).filter(Boolean).pop() || filePath;
}

function formatQuarterLabel(value: string) {
  const txt = String(value || "").toUpperCase();
  if (txt === "Q1") return "Quarter 1";
  if (txt === "Q2") return "Quarter 2";
  if (txt === "Q3") return "Quarter 3";
  if (txt === "Q4") return "Quarter 4";
  return value || "-";
}

export default function GstPortalReturnsPage() {
  const toast = useToast();
  const [financialYears, setFinancialYears] = useState<WorkspaceFinancialYear[]>([]);
  const [selectedFinancialYearId, setSelectedFinancialYearId] = useState("");
  const [returnType, setReturnType] = useState<ReturnType>("ALL");
  const [loading, setLoading] = useState(true);
  const [fetching, setFetching] = useState(false);
  const [error, setError] = useState("");
  const [run, setRun] = useState<AutomationRun | null>(null);
  const [history, setHistory] = useState<AutomationRun[]>([]);

  useEffect(() => {
    let cancelled = false;

    async function loadFinancialYears() {
      setLoading(true);
      setError("");
      try {
        const response = await api.get<WorkspaceFinancialYear[]>("/admin/financial-years");
        if (cancelled) return;

        const rows = response.data || [];
        setFinancialYears(rows);
        const activeYear = rows.find((year) => year.is_active) || rows[0] || null;
        setSelectedFinancialYearId(activeYear ? String(activeYear.id) : "");
      } catch (err: any) {
        if (cancelled) return;
        setFinancialYears([]);
        setSelectedFinancialYearId("");
        setError(err?.response?.data?.detail || "Failed to load Workspace financial years.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void loadFinancialYears();

    return () => {
      cancelled = true;
    };
  }, []);

  async function loadHistory() {
    try {
      const response = await api.get<AutomationRun[]>("/compliance/gst/automation/history");
      setHistory(response.data || []);
    } catch {
      setHistory([]);
    }
  }

  useEffect(() => {
    void loadHistory();
  }, []);

  useEffect(() => {
    if (!run?.id || ["completed", "failed"].includes(run.status)) return;

    const timer = window.setInterval(async () => {
      try {
        const response = await api.get<AutomationRun>(`/compliance/gst/automation/runs/${run.id}`);
        if (response.data.status === "failed" && response.data.error?.includes("not found")) {
          setRun(response.data);
          setFetching(false);
          window.clearInterval(timer);
          return;
        }
        setRun(response.data);
        if (response.data.status === "completed") {
          setFetching(false);
          toast.success("Download completed.");
          void loadHistory();
          window.clearInterval(timer);
        }
        if (response.data.status === "failed") {
          setFetching(false);
          toast.error(response.data.error || "GST portal automation failed.");
          void loadHistory();
          window.clearInterval(timer);
        }
      } catch (err: any) {
        const status = err?.response?.status;
        const detail = err?.response?.data?.detail || "";
        const staleMessage =
          status === 404 || status === 500
            ? "Old automation run stopped. Please start a new Fetch Data From GST Portal run."
            : detail || "Automation status could not be loaded. Please start again.";
        setRun((current) =>
          current?.id === run.id
            ? {
                ...current,
                status: "failed",
                progress: 100,
                error: staleMessage,
                messages: [...current.messages, staleMessage],
                updated_at: new Date().toISOString(),
              }
            : current,
        );
        setFetching(false);
        window.clearInterval(timer);
      }
    }, 1500);

    return () => window.clearInterval(timer);
  }, [run?.id, run?.status, toast]);

  const hasFinancialYears = financialYears.length > 0;
  const selectedFinancialYear = financialYears.find((year) => String(year.id) === selectedFinancialYearId) || null;
  const historyRows: HistoryRow[] = history.flatMap((item) => {
    const records = item.download_records || [];
    if (!records.length) {
      return (item.downloaded_files || []).map((filePath) => ({
        run_id: item.id,
        financial_year: item.financial_year,
        created_at: item.created_at,
        quarter: "-",
        month: "-",
        return_type: item.return_type,
        format: "-",
        status: item.status || "-",
        file_path: filePath,
        file_name: fileNameFromPath(filePath),
        download_date: item.updated_at || item.created_at,
        message: "",
      }));
    }
    return records.map((record) => ({
      ...record,
      run_id: item.id,
      financial_year: item.financial_year,
      created_at: item.created_at,
      file_name: record.file_name || fileNameFromPath(record.file_path || ""),
      download_date: record.download_date || item.updated_at || item.created_at,
    }));
  });

  async function fetchDataFromGstPortal() {
    setError("");
    if (fetching || (run && !["completed", "failed"].includes(run.status))) {
      toast.error("A GST portal automation run is already active.");
      return;
    }
    if (!selectedFinancialYear) {
      toast.error("Select Financial Year.");
      return;
    }

    const credentials = readGstPortalCredentials();
    if (!credentials) {
      toast.error("Save GST Portal Username and Password in Workspace > Companies & Branches > Login Credentials.");
      return;
    }

    const selectedCompanyId = getSelectedCompanyId();
    if (!selectedCompanyId) {
      toast.error("Select a company before fetching GST portal data.");
      return;
    }

    setFetching(true);
    try {
      const [companyResponse, gstinsResponse] = await Promise.all([
        api.get<Company>(`/companies/${selectedCompanyId}`),
        api.get<CompanyGstin[]>(`/companies/${selectedCompanyId}/gstins`),
      ]);
      const company = companyResponse.data;
      const savedGstins = gstinsResponse.data || [];
      const activeGstin = savedGstins.find((item) => item.is_active) || savedGstins[0] || null;
      const gstin = (activeGstin?.gstin || company.gstin || "").trim();
      if (!gstin) {
        toast.error("Selected company does not have GSTIN saved in Workspace GSTINs tab.");
        setFetching(false);
        return;
      }

      const response = await api.post<AutomationRun>("/compliance/gst/automation/fetch", {
        username: credentials.username,
        password: credentials.password,
        gstin,
        company_name: company.display_name,
        financial_year: selectedFinancialYear.fy_year || selectedFinancialYear.name,
        return_type: returnType,
      });
      setRun(response.data);
      void loadHistory();
      toast.success("GST portal automation started.");
    } catch (err: any) {
      const detail = err?.response?.data?.detail || "Failed to start GST portal automation.";
      setFetching(false);
      toast.error(detail);
      setError(detail);
    }
  }

  async function openDownloadedFile(filePath: string) {
    try {
      const response = await api.get("/compliance/gst/automation/files", {
        params: { file_path: filePath },
        responseType: "blob",
      });
      const url = URL.createObjectURL(response.data);
      window.open(url, "_blank", "noopener,noreferrer");
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (err: any) {
      toast.error(err?.response?.data?.detail || "Unable to open downloaded file.");
    }
  }

  async function downloadFile(filePath: string) {
    try {
      const response = await api.get("/compliance/gst/automation/files", {
        params: { file_path: filePath },
        responseType: "blob",
      });
      const url = URL.createObjectURL(response.data);
      const link = document.createElement("a");
      link.href = url;
      link.download = fileNameFromPath(filePath);
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      toast.error(err?.response?.data?.detail || "Unable to download file.");
    }
  }

  return (
    <div className="max-w-5xl space-y-4">
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">Financial Year</label>
            <select
              value={selectedFinancialYearId}
              onChange={(event) => setSelectedFinancialYearId(event.target.value)}
              disabled={loading || !hasFinancialYears}
              className="h-9 min-w-[180px] rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-800 disabled:bg-slate-50 disabled:text-slate-400 focus:outline-none focus:ring-2 focus:ring-primary-500"
            >
              <option value="">
                {loading ? "Loading years..." : hasFinancialYears ? "Select FY" : "No FY available"}
              </option>
              {financialYears.map((year) => (
                <option key={year.id} value={year.id}>
                  {year.fy_year || year.name}
                  {year.is_active ? " (Active)" : ""}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">GSTR</label>
            <select
              value={returnType}
              onChange={(event) => setReturnType(event.target.value as ReturnType)}
              className="h-9 min-w-[150px] rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-primary-500"
            >
              {RETURN_TYPES.map((type) => (
                <option key={type} value={type}>
                  {type}
                </option>
              ))}
            </select>
          </div>
          <button
            onClick={() => void fetchDataFromGstPortal()}
            disabled={fetching || !selectedFinancialYearId}
            className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 transition disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {fetching ? "Fetching..." : "Fetch Data From GST Portal"}
          </button>
        </div>

        {!loading && !hasFinancialYears ? (
          <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
            No financial years available in Workspace
          </div>
        ) : null}

        {error ? (
          <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {error}
          </div>
        ) : null}
      </div>

      {run ? (
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">GST Portal Automation Progress</h2>
              <p className="text-xs text-slate-500 mt-1">{run.status}</p>
            </div>
            <div className="text-xs font-semibold text-slate-600">{run.progress}%</div>
          </div>
          <div className="mt-3 h-2 rounded-full bg-slate-100 overflow-hidden">
            <div className="h-full bg-primary-600 transition-all" style={{ width: `${run.progress}%` }} />
          </div>
          <div className="mt-3 grid grid-cols-1 md:grid-cols-5 gap-2">
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
              <p className="text-[11px] text-slate-500">Current Quarter</p>
              <p className="text-xs font-semibold text-slate-800">{formatQuarterLabel(run.tracker?.current_quarter || "-")}</p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
              <p className="text-[11px] text-slate-500">Current Month</p>
              <p className="text-xs font-semibold text-slate-800">{run.tracker?.current_month || "-"}</p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
              <p className="text-[11px] text-slate-500">Current GSTR</p>
              <p className="text-xs font-semibold text-slate-800">{run.tracker?.current_return_type || "-"}</p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-emerald-50 px-3 py-2">
              <p className="text-[11px] text-emerald-700">Downloaded Files</p>
              <p className="text-xs font-semibold text-emerald-800">{run.tracker?.downloaded_files_count ?? run.downloaded_files.length}</p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-rose-50 px-3 py-2">
              <p className="text-[11px] text-rose-700">Failed Downloads</p>
              <p className="text-xs font-semibold text-rose-800">{run.tracker?.failed_downloads_count ?? 0}</p>
            </div>
          </div>
          <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3 max-h-56 overflow-auto">
            {run.messages.map((message, index) => (
              <p key={`${message}-${index}`} className="text-xs text-slate-700 py-0.5">
                {message}
              </p>
            ))}
          </div>
          {run.error ? <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{run.error}</div> : null}
          {(run.download_records?.length || run.downloaded_files.length) ? (
            <div className="mt-4">
              <h3 className="text-xs font-semibold text-slate-700 mb-2">Downloaded Files</h3>
              <div className="space-y-1">
                {(run.download_records?.length
                  ? (run.download_records || []).filter((record) => record.status === "downloaded" || record.status === "skipped")
                  : run.downloaded_files.map((filePath) => ({
                      quarter: "-",
                      month: "-",
                      return_type: run.return_type,
                      format: "-",
                      status: "downloaded",
                      file_path: filePath,
                      file_name: fileNameFromPath(filePath),
                      download_date: run.updated_at,
                      message: "",
                    }))
                ).map((record, index) => {
                  const file = record.file_path;
                  return (
                    <div key={`${file}-${index}`} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-600">
                      <span className="min-w-0 flex-1 truncate" title={file}>
                        {record.file_name || fileNameFromPath(file)}
                      </span>
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] text-slate-500">{record.quarter}/{record.month} · {record.return_type}</span>
                        {file ? <button onClick={() => void openDownloadedFile(file)} className="h-7 px-3 rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50">View</button> : null}
                        {file ? <button onClick={() => void downloadFile(file)} className="h-7 px-3 rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50">Download</button> : null}
                        {file ? <button onClick={() => void downloadFile(file)} className="h-7 px-3 rounded-md bg-primary-600 text-white hover:bg-primary-700">Re-download</button> : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {historyRows.length ? (
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <h2 className="text-sm font-semibold text-slate-900">Download History</h2>
          <div className="mt-3 overflow-auto border border-slate-200 rounded-lg">
            <table className="min-w-full text-xs">
              <thead className="bg-slate-50 text-slate-500">
                <tr>
                  <th className="text-left px-3 py-2 font-semibold">Download Date</th>
                  <th className="text-left px-3 py-2 font-semibold">Financial Year</th>
                  <th className="text-left px-3 py-2 font-semibold">Quarter</th>
                  <th className="text-left px-3 py-2 font-semibold">Month</th>
                  <th className="text-left px-3 py-2 font-semibold">GSTR Type</th>
                  <th className="text-left px-3 py-2 font-semibold">File Name</th>
                  <th className="text-left px-3 py-2 font-semibold">Status</th>
                  <th className="text-right px-3 py-2 font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody>
                {historyRows.map((row, index) => (
                  <tr key={`${row.run_id}-${row.file_path}-${index}`} className="border-t border-slate-100">
                    <td className="px-3 py-2 text-slate-600">{new Date(row.download_date || row.created_at).toLocaleString()}</td>
                    <td className="px-3 py-2 text-slate-600">{row.financial_year}</td>
                    <td className="px-3 py-2 text-slate-600">{formatQuarterLabel(row.quarter)}</td>
                    <td className="px-3 py-2 text-slate-600">{row.month || "-"}</td>
                    <td className="px-3 py-2 text-slate-600">{row.return_type || "-"}</td>
                    <td className="px-3 py-2 text-slate-600">{row.file_name || "-"}</td>
                    <td className="px-3 py-2 text-slate-600">{row.status || "-"}</td>
                    <td className="px-3 py-2 text-right text-slate-600">
                      <div className="flex items-center justify-end gap-2">
                        {row.file_path ? (
                          <>
                            <button onClick={() => void openDownloadedFile(row.file_path)} className="h-7 px-2 rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50">View</button>
                            <button onClick={() => void downloadFile(row.file_path)} className="h-7 px-2 rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50">Download</button>
                            <button onClick={() => void downloadFile(row.file_path)} className="h-7 px-2 rounded-md bg-primary-600 text-white hover:bg-primary-700">Re-download</button>
                          </>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </div>
  );
}
